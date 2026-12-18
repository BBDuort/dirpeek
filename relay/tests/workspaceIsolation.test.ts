import {
  HTTP_STATUS_OK,
  HTTP_STATUS_SERVICE_UNAVAILABLE,
  RELAY_WS_PING_MESSAGE,
  RELAY_WS_PONG_MESSAGE,
  TOOL_NAME_WORKSPACES,
  TOOL_SEARCH,
  TOOL_TREE,
  WORKSPACE_OFFLINE,
  WS_CLOSE_NORMAL,
  WS_CLOSE_REASON_SHUTDOWN,
  WS_CLOSE_REPLACED_BY_NEW_SESSION,
} from "@dirpeek/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ONE, WS_CLOSE_ABNORMAL, ZERO } from "../src/constants.js";
import { createRelayHarness } from "./helpers.js";
import { callTool, KEY_A, KEY_B, readForwarded, reply, RPC_ID } from "./workspaceFixtures.js";

const ALPHA = { workspace: "Alpha", workspaceKey: KEY_A };
const BETA = { workspace: "Beta", workspaceKey: KEY_B };
const SEARCH_ARGS = { pattern: "dirpeek", subpath: "src" };

afterEach(() => {
  vi.useRealTimers();
});

describe("per-socket MCP isolation", () => {
  it.each(["shutdown", "disconnect", "error", "replacement", "send failure"])(
    "fails only the affected workspace on %s",
    async (event) => {
      vi.useFakeTimers();
      const harness = createRelayHarness();
      harness.state.keepClosedSocketsInList = true;
      const { serverSocket: alpha } = await harness.connectCli(ALPHA);
      const { serverSocket: beta } = await harness.connectCli(BETA);
      const awake = harness.simulateHibernation();
      expect(harness.state.autoResponsePair).toEqual({
        request: RELAY_WS_PING_MESSAGE,
        response: RELAY_WS_PONG_MESSAGE,
      });

      const first = harness.sendMcp(callTool(TOOL_TREE, { workspace: "ALPHA" }));
      const second = harness.sendMcp(callTool(TOOL_SEARCH, { workspace: "bEtA", ...SEARCH_ARGS }));
      const frameA = await readForwarded(alpha);
      const frameB = await readForwarded(beta);
      expect(frameA.payload).toEqual(callTool(TOOL_TREE, {}));
      expect(frameB.payload).toEqual(callTool(TOOL_SEARCH, SEARCH_ARGS));
      expect(frameA.requestId).not.toBe(frameB.requestId);
      await reply(harness, alpha, frameB, "wrong socket");

      const socket = alpha as unknown as WebSocket;
      switch (event) {
        case "shutdown":
          await awake.webSocketClose(socket, WS_CLOSE_NORMAL, WS_CLOSE_REASON_SHUTDOWN, true);
          break;
        case "disconnect":
          await awake.webSocketClose(socket, WS_CLOSE_ABNORMAL, "", false);
          break;
        case "error":
          await awake.webSocketError(socket, new Error("connection lost"));
          break;
        case "replacement":
          await harness.connectCli({ ...ALPHA, workspace: "New", explicit: true });
          expect(alpha.closeCalls).toMatchObject([{ code: WS_CLOSE_REPLACED_BY_NEW_SESSION }]);
          break;
        case "send failure": {
          alpha.throwOnSend = true;
          const failed = await harness.sendMcp(callTool(TOOL_TREE, { workspace: "alpha" }));
          expect(failed.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
          break;
        }
      }

      const offline = await first;
      expect(offline.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
      expect(await offline.json()).toMatchObject({ id: RPC_ID, error: { code: WORKSPACE_OFFLINE } });
      expect(vi.getTimerCount()).toBe(ONE);
      expect(beta.closeCalls).toEqual([]);
      await reply(harness, beta, frameB, "still active");
      const success = await second;
      expect(success.status).toBe(HTTP_STATUS_OK);
      expect(await success.json()).toMatchObject({ id: RPC_ID, result: "still active" });
      expect(vi.getTimerCount()).toBe(ZERO);

      harness.simulateHibernation();
      const list = await harness.sendMcp(callTool(TOOL_NAME_WORKSPACES));
      const text = event === "replacement" ? "workspaces (2):\nBeta\nNew" : "workspaces (1):\nBeta";
      expect(await list.json()).toMatchObject({ result: { content: [{ text }] } });
    },
  );
});
