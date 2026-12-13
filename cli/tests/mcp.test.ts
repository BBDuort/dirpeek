import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  INVALID_PARAMS,
  INVALID_REQUEST,
  JSON_RPC_VERSION,
  MCP_PROTOCOL_VERSION,
  METHOD_NOT_FOUND,
  type JsonRpcErrorResponse,
  type JsonRpcSuccessResponse,
  type McpInitializeResult,
  type McpToolCallResult,
  type McpToolsListResult,
} from "@dirpeek/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createMcpDispatcher } from "../src/mcp/dispatcher.js";
import {
  createTempWorkspace,
  initGitRepo,
  runGit,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const workspaces: TempWorkspace[] = [];

afterEach(async () => {
  while (workspaces.length > 0) {
    const ws = workspaces.pop();
    if (ws !== undefined) {
      await ws.cleanup();
    }
  }
});

async function makeWorkspace(): Promise<TempWorkspace> {
  const ws = await createTempWorkspace("dirpeek-mcp-");
  workspaces.push(ws);
  return ws;
}

describe("MCP JSON-RPC dispatcher", () => {
  it("handles initialize, notifications/initialized, ping, and exposes only the 4 read-only tools", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, "hello.txt", "world\n");
    const dispatcher = await createMcpDispatcher(ws.root);

    const initResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: 1,
      method: "initialize",
      params: {},
    })) as JsonRpcSuccessResponse;
    const initResult = initResp.result as McpInitializeResult;
    expect(initResp.id).toBe(1);
    expect(initResult.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
    expect(initResult.serverInfo.name).toBe("dirpeek");
    expect(initResult.capabilities.tools).toEqual({});

    const initializedNotification = await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      method: "notifications/initialized",
    });
    expect(initializedNotification).toBeNull();

    const pingResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: 2,
      method: "ping",
    })) as JsonRpcSuccessResponse;
    expect(pingResp.result).toEqual({});

    const listResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: 3,
      method: "tools/list",
    })) as JsonRpcSuccessResponse;
    const listResult = listResp.result as McpToolsListResult;
    const toolNames = listResult.tools.map((tool) => tool.name);
    expect(toolNames).toEqual(["tree", "search", "read_lines", "git_diff"]);
    expect(toolNames).not.toContain("write_file");
    expect(toolNames).not.toContain("exec");
    expect(toolNames).not.toContain("delete_file");
  });

  it("dispatches tools/call for all 4 tools and surfaces security errors with isError=true", async () => {
    const ws = await makeWorkspace();
    await initGitRepo(ws.root);
    await writeWorkspaceFile(ws.root, "src/main.ts", "export const greeting = 'hi';\n");
    await writeWorkspaceFile(ws.root, ".env", "SECRET=top\n");
    await runGit(ws.root, ["add", "src/main.ts"]);
    await runGit(ws.root, ["commit", "-m", "init"]);
    await writeWorkspaceFile(ws.root, "src/main.ts", "export const greeting = 'hello';\n");

    const dispatcher = await createMcpDispatcher(ws.root);

    const treeResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "tree-1",
      method: "tools/call",
      params: { name: "tree", arguments: { depth: 2 } },
    })) as JsonRpcSuccessResponse;
    const treeCall = treeResp.result as McpToolCallResult;
    expect(treeCall.isError).toBeUndefined();
    expect(treeCall.content[0]?.text).toContain("main.ts");

    const searchResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "search-1",
      method: "tools/call",
      params: { name: "search", arguments: { pattern: "greeting" } },
    })) as JsonRpcSuccessResponse;
    const searchCall = searchResp.result as McpToolCallResult;
    expect(searchCall.isError).toBeUndefined();
    expect(searchCall.content[0]?.text).toContain("src/main.ts");

    const readResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "read-1",
      method: "tools/call",
      params: {
        name: "read_lines",
        arguments: { items: [{ path: "src/main.ts", startLine: 1, endLine: 1 }] },
      },
    })) as JsonRpcSuccessResponse;
    const readCall = readResp.result as McpToolCallResult;
    expect(readCall.isError).toBeUndefined();
    expect(readCall.content[0]?.text).toContain("hello");

    const diffResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "diff-1",
      method: "tools/call",
      params: { name: "git_diff", arguments: { staged: false } },
    })) as JsonRpcSuccessResponse;
    const diffCall = diffResp.result as McpToolCallResult;
    expect(diffCall.isError).toBeUndefined();
    expect(diffCall.content[0]?.text).toContain("+export const greeting = 'hello';");

    const secretReadResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "secret-1",
      method: "tools/call",
      params: {
        name: "read_lines",
        arguments: { items: [{ path: ".env" }] },
      },
    })) as JsonRpcSuccessResponse;
    const secretCall = secretReadResp.result as McpToolCallResult;
    expect(secretCall.isError).toBe(true);
    expect(secretCall.content[0]?.text).toContain("secret denylist");
  });

  it("returns JSON-RPC error codes for unknown tool, invalid params, unknown method, and invalid request", async () => {
    const ws = await makeWorkspace();
    const dispatcher = await createMcpDispatcher(ws.root);

    const unknownTool = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: 10,
      method: "tools/call",
      params: { name: "write_file", arguments: {} },
    })) as JsonRpcErrorResponse;
    expect(unknownTool.error.code).toBe(INVALID_PARAMS);

    const badParams = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: 11,
      method: "tools/call",
      params: {
        name: "read_lines",
        arguments: { items: [{ path: "a.txt", startLine: 5, endLine: 2 }] },
      },
    })) as JsonRpcErrorResponse;
    expect(badParams.error.code).toBe(INVALID_PARAMS);

    const unknownMethod = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: 12,
      method: "resources/list",
    })) as JsonRpcErrorResponse;
    expect(unknownMethod.error.code).toBe(METHOD_NOT_FOUND);

    const invalidReq = (await dispatcher.dispatch({
      jsonrpc: "1.0",
      id: 13,
      method: "ping",
    })) as JsonRpcErrorResponse;
    expect(invalidReq.error.code).toBe(INVALID_REQUEST);
  });

  it("serializes tools/call output as compact JSON within DEFAULT_RESPONSE_BYTE_BUDGET", async () => {
    const ws = await makeWorkspace();
    const longLine = "y".repeat(250);
    const largeLines = Array.from(
      { length: 350 },
      (_, index) => `L${String(index + 1).padStart(3, "0")}:${longLine}`,
    );
    await writeWorkspaceFile(ws.root, "large.txt", largeLines.join("\n"));

    const dispatcher = await createMcpDispatcher(ws.root);

    const resp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "compact-1",
      method: "tools/call",
      params: {
        name: "read_lines",
        arguments: { items: [{ path: "large.txt", startLine: 1, endLine: 350 }] },
      },
    })) as JsonRpcSuccessResponse;

    const callResult = resp.result as McpToolCallResult;
    expect(callResult.isError).toBeUndefined();
    const text = callResult.content[0]?.text ?? "";
    expect(text.includes("\n  ")).toBe(false);
    const parsed = JSON.parse(text) as { truncated: boolean };
    expect(text).toBe(JSON.stringify(parsed));
    expect(parsed.truncated).toBe(true);
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
  });
});
