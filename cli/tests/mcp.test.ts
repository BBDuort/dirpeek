import fs from "node:fs/promises";
import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  INTERNAL_ERROR,
  INVALID_PARAMS,
  INVALID_REQUEST,
  JSON_RPC_VERSION,
  MAX_SEARCH_PATTERN_LENGTH,
  MCP_PROTOCOL_VERSION,
  METHOD_NOT_FOUND,
  type JsonRpcErrorResponse,
  type JsonRpcSuccessResponse,
  type McpInitializeResult,
  type McpToolCallResult,
  type McpToolsListResult,
} from "@dirpeek/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ERROR_MESSAGE_INTERNAL_WORKSPACE_READ, ONE } from "../src/constants.js";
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
  it("handles initialize, notifications/initialized, ping, and exposes only the 5 read-only tools", async () => {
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
    expect(toolNames).toEqual(["tree", "search", "read_lines", "git_diff", "outline"]);
    expect(toolNames).not.toContain("write_file");
    expect(toolNames).not.toContain("exec");
    expect(toolNames).not.toContain("delete_file");
  });

  it("dispatches tools/call for all 5 tools and surfaces security errors with isError=true", async () => {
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

    const outlineResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "outline-1",
      method: "tools/call",
      params: { name: "outline", arguments: { subpath: "src", glob: "*.ts", includeImports: true } },
    })) as JsonRpcSuccessResponse;
    const outlineCall = outlineResp.result as McpToolCallResult;
    expect(outlineCall.isError).toBeUndefined();
    expect(outlineCall.content[0]?.text).toContain("src/main.ts");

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

  it("exposes new optional tree and git_diff schema fields and rejects invalid parameter combinations", async () => {
    const ws = await makeWorkspace();
    await initGitRepo(ws.root);
    await writeWorkspaceFile(ws.root, "src/index.ts", "export const ok = true;\n");
    await runGit(ws.root, ["add", "src/index.ts"]);
    await runGit(ws.root, ["commit", "-m", "initial"]);

    const dispatcher = await createMcpDispatcher(ws.root);

    const listResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "schema-1",
      method: "tools/list",
    })) as JsonRpcSuccessResponse;
    const listResult = listResp.result as McpToolsListResult;
    expect(listResult.tools.map((tool) => tool.name)).toEqual([
      "tree",
      "search",
      "read_lines",
      "git_diff",
      "outline",
    ]);

    const treeDef = listResult.tools.find((tool) => tool.name === "tree");
    expect(treeDef?.inputSchema.properties["glob"]?.type).toBe("string");
    expect(treeDef?.inputSchema.properties["includeStats"]?.type).toBe("boolean");
    expect(treeDef?.inputSchema.properties["includeGit"]?.type).toBe("boolean");

    const searchDef = listResult.tools.find((tool) => tool.name === "search");
    expect(searchDef?.inputSchema.properties["glob"]?.type).toBe("string");
    expect(searchDef?.inputSchema.properties["filesOnly"]?.type).toBe("boolean");

    const readDef = listResult.tools.find((tool) => tool.name === "read_lines");
    expect(readDef?.inputSchema.properties["lineNumbers"]).toMatchObject({ type: "boolean", default: true });
    expect(readDef?.inputSchema.properties["items"]?.items).toMatchObject({
      properties: { symbol: { type: "string" } },
    });
    const diffDef = listResult.tools.find((tool) => tool.name === "git_diff");
    expect(diffDef?.inputSchema.properties["commit"]?.type).toBe("string");
    expect(diffDef?.inputSchema.properties["baseRef"]?.type).toBe("string");
    expect(diffDef?.inputSchema.properties["statOnly"]?.type).toBe("boolean");

    const outlineDef = listResult.tools.find((tool) => tool.name === "outline");
    expect(outlineDef?.inputSchema.properties["subpath"]?.type).toBe("string");
    expect(outlineDef?.inputSchema.properties["glob"]?.type).toBe("string");
    expect(outlineDef?.inputSchema.properties["includeImports"]).toMatchObject({ type: "boolean", default: false });
    expect(outlineDef?.inputSchema.properties["maxFiles"]?.type).toBe("integer");

    const validTreeResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "tree-opts-1",
      method: "tools/call",
      params: {
        name: "tree",
        arguments: { glob: "*.ts", includeStats: true, includeGit: true },
      },
    })) as JsonRpcSuccessResponse;
    const validTreeCall = validTreeResp.result as McpToolCallResult;
    expect(validTreeCall.isError).toBeUndefined();
    const parsedTree = JSON.parse(validTreeCall.content[0]?.text ?? "{}") as {
      tree: string;
      git?: { isGitRepository: boolean; recentCommits?: readonly unknown[] };
    };
    expect(parsedTree.tree).toContain("1 line");
    expect(parsedTree.git?.isGitRepository).toBe(true);

    for (const params of [
      { name: "tree", arguments: { glob: "*.{ts,}" } },
      { name: "tree", arguments: { glob: true } },
      { name: "outline", arguments: { includeImports: "yes" } },
    ]) {
      const invalid = (await dispatcher.dispatch({
        jsonrpc: JSON_RPC_VERSION,
        id: "bad-filter",
        method: "tools/call",
        params,
      })) as JsonRpcErrorResponse;
      expect(invalid.error.code).toBe(INVALID_PARAMS);
    }

    const unknownTreeParam = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-tree-1",
      method: "tools/call",
      params: { name: "tree", arguments: { unknownFlag: true } },
    })) as JsonRpcErrorResponse;
    expect(unknownTreeParam.error.code).toBe(INVALID_PARAMS);

    const badIncludeGitType = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-tree-2",
      method: "tools/call",
      params: { name: "tree", arguments: { includeGit: "yes" } },
    })) as JsonRpcErrorResponse;
    expect(badIncludeGitType.error.code).toBe(INVALID_PARAMS);

    const unknownDiffParam = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-diff-1",
      method: "tools/call",
      params: { name: "git_diff", arguments: { extra: 1 } },
    })) as JsonRpcErrorResponse;
    expect(unknownDiffParam.error.code).toBe(INVALID_PARAMS);

    const stagedAndBaseRef = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-diff-2",
      method: "tools/call",
      params: {
        name: "git_diff",
        arguments: { staged: true, baseRef: "HEAD" },
      },
    })) as JsonRpcErrorResponse;
    expect(stagedAndBaseRef.error.code).toBe(INVALID_PARAMS);

    const flagInjectionRef = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-diff-3",
      method: "tools/call",
      params: {
        name: "git_diff",
        arguments: { baseRef: "--output=evil" },
      },
    })) as JsonRpcErrorResponse;
    expect(flagInjectionRef.error.code).toBe(INVALID_PARAMS);

    const whitespaceRef = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-diff-4",
      method: "tools/call",
      params: {
        name: "git_diff",
        arguments: { baseRef: "   " },
      },
    })) as JsonRpcErrorResponse;
    expect(whitespaceRef.error.code).toBe(INVALID_PARAMS);

    const controlCharRef = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-diff-5",
      method: "tools/call",
      params: {
        name: "git_diff",
        arguments: { baseRef: "HEAD\n--stat" },
      },
    })) as JsonRpcErrorResponse;
    expect(controlCharRef.error.code).toBe(INVALID_PARAMS);

    const badStatOnlyType = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-diff-6",
      method: "tools/call",
      params: {
        name: "git_diff",
        arguments: { statOnly: "true" },
      },
    })) as JsonRpcErrorResponse;
    expect(badStatOnlyType.error.code).toBe(INVALID_PARAMS);

    const badSearchGlob = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-search-glob",
      method: "tools/call",
      params: {
        name: "search",
        arguments: { pattern: "ok", glob: "   " },
      },
    })) as JsonRpcErrorResponse;
    expect(badSearchGlob.error.code).toBe(INVALID_PARAMS);

    const badSearchFilesOnly = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-search-files-only",
      method: "tools/call",
      params: {
        name: "search",
        arguments: { pattern: "ok", filesOnly: "yes" },
      },
    })) as JsonRpcErrorResponse;
    expect(badSearchFilesOnly.error.code).toBe(INVALID_PARAMS);

    const badOutlineParam = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-outline-1",
      method: "tools/call",
      params: {
        name: "outline",
        arguments: { unknownKey: true },
      },
    })) as JsonRpcErrorResponse;
    expect(badOutlineParam.error.code).toBe(INVALID_PARAMS);

    const badOutlineMaxFiles = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-outline-2",
      method: "tools/call",
      params: {
        name: "outline",
        arguments: { maxFiles: 0 },
      },
    })) as JsonRpcErrorResponse;
    expect(badOutlineMaxFiles.error.code).toBe(INVALID_PARAMS);

    const badOutlineGlob = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-outline-3",
      method: "tools/call",
      params: {
        name: "outline",
        arguments: { glob: "*.ts\u0000" },
      },
    })) as JsonRpcErrorResponse;
    expect(badOutlineGlob.error.code).toBe(INVALID_PARAMS);

    const searchFilesOnlyResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "search-files-only",
      method: "tools/call",
      params: {
        name: "search",
        arguments: { pattern: "ok", glob: "src/**/*.ts", filesOnly: true },
      },
    })) as JsonRpcSuccessResponse;
    const searchFilesOnlyCall = searchFilesOnlyResp.result as McpToolCallResult;
    expect(searchFilesOnlyCall.isError).toBeUndefined();
    const parsedSearch = JSON.parse(searchFilesOnlyCall.content[0]?.text ?? "{}") as {
      matches: readonly unknown[];
      files?: readonly { path: string; matchCount: number; firstLineNumber: number }[];
      hitCount: number;
    };
    expect(parsedSearch.matches).toEqual([]);
    expect(parsedSearch.files).toEqual([
      { path: "src/index.ts", matchCount: 1, firstLineNumber: 1 },
    ]);
    expect(parsedSearch.hitCount).toBe(1);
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

  it("sanitizes unexpected filesystem errors in INTERNAL_ERROR without leaking local absolute paths and enforces MAX_SEARCH_PATTERN_LENGTH", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, "src/index.ts", "export const value = 1;\n");
    const dispatcher = await createMcpDispatcher(ws.root);

    const oversizedPatternResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "pattern-too-long",
      method: "tools/call",
      params: {
        name: "search",
        arguments: { pattern: "x".repeat(MAX_SEARCH_PATTERN_LENGTH + ONE) },
      },
    })) as JsonRpcErrorResponse;
    expect(oversizedPatternResp.error.code).toBe(INVALID_PARAMS);

    const readdirSpy = vi.spyOn(fs, "readdir").mockRejectedValueOnce(
      Object.assign(
        new Error(`EACCES: permission denied, scandir '${dispatcher.canonicalRoot}'`),
        { code: "EACCES" },
      ),
    );
    try {
      const errorResp = (await dispatcher.dispatch({
        jsonrpc: JSON_RPC_VERSION,
        id: "sanitized-internal",
        method: "tools/call",
        params: { name: "tree", arguments: {} },
      })) as JsonRpcErrorResponse;

      expect(errorResp.error.code).toBe(INTERNAL_ERROR);
      expect(errorResp.error.message).toBe(ERROR_MESSAGE_INTERNAL_WORKSPACE_READ);
      expect(errorResp.error.message).not.toContain(dispatcher.canonicalRoot);
      expect(errorResp.error.message).not.toContain("EACCES");
    } finally {
      readdirSpy.mockRestore();
    }
  });
});
