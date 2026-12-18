import { createHash } from "node:crypto";
import path from "node:path";
import {
  HEADER_DIRPEEK_WORKSPACE,
  HEADER_DIRPEEK_WORKSPACE_EXPLICIT,
  HEADER_DIRPEEK_WORKSPACE_KEY,
  JSON_RPC_VERSION,
  MCP_METHOD_TOOLS_CALL,
  RELAY_WS_WORKSPACE_EXPLICIT_HEADER_VALUE,
  TOOL_NAME_WORKSPACES,
  TOOL_READ_LINES,
  WS_CLOSE_REASON_WORKSPACE_NAME_CONFLICT,
  WS_CLOSE_WORKSPACE_NAME_CONFLICT,
} from "@dirpeek/shared";
import { expect, it, vi } from "vitest";
import { ONE, ZERO } from "../src/constants.js";
import { createMcpDispatcher } from "../src/mcp/dispatcher.js";
import { createRelayClient } from "../src/relay/client.js";
import type { RelayClient } from "../src/relay/types.js";
import { createTempWorkspace, writeWorkspaceFile } from "./helpers.js";
import { startRelayBridge } from "./relayBridge.js";

const SECRET = "test-workspace-relay-key";
const FILE = "notes.txt";

it("latches concurrent clients through RelaySession and detaches only the selected root", async () => {
  const ws = await createTempWorkspace("dirpeek-bridge-");
  const relay = await startRelayBridge(SECRET);
  const clients: RelayClient[] = [];

  async function latch(folder: string, workspaceName?: string) {
    const root = path.join(ws.root, folder, "app");
    await writeWorkspaceFile(root, FILE, folder);
    const dispatcher = await createMcpDispatcher(root, { workspaceName });
    const onConnected = vi.fn();
    const onWorkspaceConflict = vi.fn();
    const onReconnectScheduled = vi.fn();
    const onStateChange = vi.fn();
    const client = createRelayClient({
      relayUrl: relay.relayUrl,
      secret: SECRET,
      dispatcher,
      workspaceExplicit: workspaceName !== undefined,
      onConnected,
      onWorkspaceConflict,
      onReconnectScheduled,
      onStateChange,
    });
    clients.push(client);
    client.start();
    await vi.waitFor(() => expect(client.getState()).not.toBe("connecting"));
    const request = relay.requests.at(-ONE)!;
    expect(request.headers.get(HEADER_DIRPEEK_WORKSPACE)).toBe(dispatcher.workspaceName);
    expect(request.headers.get(HEADER_DIRPEEK_WORKSPACE_KEY)).toBe(
      createHash("sha256").update(dispatcher.canonicalRoot).digest("hex"),
    );
    expect(request.headers.get(HEADER_DIRPEEK_WORKSPACE_EXPLICIT)).toBe(
      workspaceName ? RELAY_WS_WORKSPACE_EXPLICIT_HEADER_VALUE : null,
    );
    expect(Array.from(request.headers.values()).join("\n")).not.toContain(dispatcher.canonicalRoot);
    return { client, onConnected, onWorkspaceConflict, onReconnectScheduled, onStateChange };
  }

  async function call(name: string, args = {}) {
    const response = await relay.sendMcp({
      jsonrpc: JSON_RPC_VERSION, id: ONE, method: MCP_METHOD_TOOLS_CALL,
      params: { name, arguments: args },
    });
    const body = await response.json() as { result: { content: { text: string }[]; isError?: boolean } };
    return body.result;
  }
  const list = async () => (await call(TOOL_NAME_WORKSPACES)).content[ZERO]?.text;
  const read = (workspace?: string) => call(TOOL_READ_LINES, { workspace, items: [{ path: FILE }] });
  try {
    const first = await latch("first");
    const second = await latch("second");
    expect(first.onConnected).toHaveBeenCalledWith("app");
    expect(second.onConnected).toHaveBeenCalledWith("app-2");
    expect(await list()).toBe("workspaces (2):\napp\napp-2");
    expect((await read()).isError).toBe(true);
    const [left, right] = await Promise.all([read("APP"), read("app-2")]);
    expect(left.content[ZERO]?.text).toBe("=== notes.txt [L1-1/1] ===\nL1: first");
    expect(right.content[ZERO]?.text).toBe("=== notes.txt [L1-1/1] ===\nL1: second");

    const rejected = await latch("third", "APP");
    expect(rejected.client.getState()).toBe("workspace_conflict");
    expect(rejected.onWorkspaceConflict).toHaveBeenCalledWith({
      code: WS_CLOSE_WORKSPACE_NAME_CONFLICT, reason: WS_CLOSE_REASON_WORKSPACE_NAME_CONFLICT,
    });
    expect(rejected.onStateChange).not.toHaveBeenCalledWith("connected");
    expect(rejected.onConnected).not.toHaveBeenCalled();
    expect(rejected.onReconnectScheduled).not.toHaveBeenCalled();
    expect(await list()).toBe("workspaces (2):\napp\napp-2");

    await first.client.stop();
    await vi.waitFor(async () => expect(await list()).toBe("workspaces (1):\napp-2"));
    expect((await read("app")).isError).toBe(true);
    expect(await read()).toEqual(right);
    await second.client.stop();
    await vi.waitFor(async () => expect(await list()).toBe("No workspaces are currently latched."));
  } finally {
    await Promise.all(clients.map((client) => client.stop()));
    await relay.stop();
    await ws.cleanup();
  }
});
