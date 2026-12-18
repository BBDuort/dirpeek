import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";
import { WebSocketServer } from "ws";
import { HTTP_STATUS_SWITCHING_PROTOCOLS } from "../../relay/src/constants.js";
import { UTF8_ENCODING, ZERO } from "../src/constants.js";
import { LOCAL_MCP_EPHEMERAL_PORT, LOCAL_MCP_LOOPBACK_HOST } from "../src/temp/constants.js";

interface RelayPeer {
  readonly closeCalls: { code?: number; reason?: string }[];
  send(message: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

interface RelayHarness {
  dispatch(request: Request): Promise<Response & { webSocket: { peer: RelayPeer } }>;
  sendMcp(body: unknown): Promise<Response>;
  getDurableObject(): {
    webSocketMessage(peer: RelayPeer, text: string): Promise<void>;
    webSocketClose(peer: RelayPeer, code: number, reason: string, clean: boolean): Promise<void>;
  };
}

export async function startRelayBridge(secret: string) {
  const { createRelayHarness } = await vi.importActual<{
    createRelayHarness(secret: string): RelayHarness;
  }>("../../relay/tests/helpers.js");
  const relay = createRelayHarness(secret);
  const server = createServer();
  const sockets = new WebSocketServer({ noServer: true });
  const requests: Request[] = [];

  server.on("upgrade", async (incoming, stream, head) => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (typeof value === "string") {
        headers.set(name, value);
      }
    }
    const request = new Request(new URL(incoming.url!, relayUrl), { headers });
    requests.push(request);
    const response = await relay.dispatch(request);
    if (response.status !== HTTP_STATUS_SWITCHING_PROTOCOLS) {
      stream.destroy();
      return;
    }
    const peer = response.webSocket.peer;
    sockets.once("headers", (lines) => {
      response.headers.forEach((value, key) => lines.push(`${key}: ${value}`));
    });
    sockets.handleUpgrade(incoming, stream, head, (socket) => {
      const rejected = peer.closeCalls[ZERO];
      if (rejected) {
        socket.close(rejected.code, rejected.reason);
        return;
      }
      const close = peer.close.bind(peer);
      peer.close = (code, reason) => {
        close(code, reason);
        socket.close(code, reason);
      };
      peer.send = (message) => socket.send(message);
      socket.on("message", (data) => {
        void relay.getDurableObject().webSocketMessage(peer, data.toString());
      });
      socket.on("close", (code, reason) => {
        void relay.getDurableObject().webSocketClose(peer, code, reason.toString(UTF8_ENCODING), true);
      });
    });
  });
  server.listen(LOCAL_MCP_EPHEMERAL_PORT, LOCAL_MCP_LOOPBACK_HOST);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const relayUrl = `http://${LOCAL_MCP_LOOPBACK_HOST}:${port}`;
  return {
    relayUrl,
    requests,
    sendMcp: relay.sendMcp,
    async stop() {
      for (const socket of sockets.clients) {
        socket.terminate();
      }
      sockets.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
