import fs from "node:fs/promises";
import {
  ALLOWED_TOOL_NAMES,
  DEFAULT_RESPONSE_BYTE_BUDGET,
  INTERNAL_ERROR,
  INVALID_PARAMS,
  INVALID_REQUEST,
  JSON_RPC_VERSION,
  MAX_SEARCH_PATTERN_LENGTH,
  MAX_WORKSPACE_NAME_LENGTH,
  MCP_PROTOCOL_VERSION,
  METHOD_NOT_FOUND,
  WORKSPACE_NAME_PATTERN,
  type JsonRpcErrorResponse,
  type JsonRpcSuccessResponse,
  type McpInitializeResult,
  type McpToolCallResult,
  type McpToolsListResult,
} from "@dirpeek/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ERROR_MESSAGE_INTERNAL_WORKSPACE_READ,
  FIRST_LINE_NUMBER,
  ONE,
  ZERO,
} from "../src/constants.js";
import { createMcpDispatcher } from "../src/mcp/dispatcher.js";
import * as gitRunner from "../src/tools/gitRunner.js";
import {
  createTempWorkspace,
  initGitRepo,
  runGit,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const INITIALIZE_RPC_ID = 1;
const PING_RPC_ID = 2;
const LIST_RPC_ID = 3;
const UNKNOWN_TOOL_RPC_ID = 10;
const BAD_PARAMS_RPC_ID = 11;
const UNKNOWN_METHOD_RPC_ID = 12;
const INVALID_REQUEST_RPC_ID = 13;
const NESTED_TREE_DEPTH = 2;
const REVERSED_RANGE = { startLine: 5, endLine: 2 } as const;
const LONG_LINE_LENGTH = 250;
const LARGE_FILE_LINES = 350;
const LINE_LABEL_WIDTH = 3;
const workspaces: TempWorkspace[] = [];

afterEach(async () => {
  while (workspaces.length > ZERO) {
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
  it("keeps local paths from git ls-files failures out of MCP results", async () => {
    const ws = await makeWorkspace();
    await initGitRepo(ws.root);
    const dispatcher = await createMcpDispatcher(ws.root);
    const runGitCommand = gitRunner.runGitCommand;
    const git = vi.spyOn(gitRunner, "runGitCommand").mockImplementation(async (cwd, args) => {
      if (args.includes("ls-files")) {
        throw new Error(`fatal: failed to open ${cwd}`);
      }
      return runGitCommand(cwd, args);
    });
    try {
      const response = await dispatcher.dispatch({
        jsonrpc: JSON_RPC_VERSION,
        id: "untracked",
        method: "tools/call",
        params: { name: "git_diff", arguments: {} },
      });
      expect(response).toMatchObject({
        result: { isError: true, content: [{ type: "text", text: "git ls-files failed" }] },
      });
      const serializedRoot = JSON.stringify(dispatcher.canonicalRoot).slice(ONE, -ONE);
      expect(JSON.stringify(response)).not.toContain(serializedRoot);
    } finally {
      git.mockRestore();
    }
  });

  it("handles initialize, notifications/initialized, ping, and exposes only the six read-only tools", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, "hello.txt", "world\n");
    const dispatcher = await createMcpDispatcher(ws.root);

    const initResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: INITIALIZE_RPC_ID,
      method: "initialize",
      params: {},
    })) as JsonRpcSuccessResponse;
    const initResult = initResp.result as McpInitializeResult;
    expect(initResp.id).toBe(INITIALIZE_RPC_ID);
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
      id: PING_RPC_ID,
      method: "ping",
    })) as JsonRpcSuccessResponse;
    expect(pingResp.result).toEqual({});

    const listResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: LIST_RPC_ID,
      method: "tools/list",
    })) as JsonRpcSuccessResponse;
    const listResult = listResp.result as McpToolsListResult;
    const toolNames = listResult.tools.map((tool) => tool.name);
    expect(toolNames).toEqual(ALLOWED_TOOL_NAMES);
    expect(toolNames).not.toContain("write_file");
    expect(toolNames).not.toContain("exec");
    expect(toolNames).not.toContain("delete_file");
    for (const tool of listResult.tools) {
      expect(tool.annotations, tool.name).toStrictEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
    }
  });

  it("dispatches tools/call for all five file tools and surfaces security errors with isError=true", async () => {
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
      params: { name: "tree", arguments: { depth: NESTED_TREE_DEPTH } },
    })) as JsonRpcSuccessResponse;
    const treeCall = treeResp.result as McpToolCallResult;
    expect(treeCall.isError).toBeUndefined();
    expect(treeCall.content[ZERO]?.text).toBe(".\n  src/\n    main.ts");

    const searchResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "search-1",
      method: "tools/call",
      params: { name: "search", arguments: { pattern: "greeting" } },
    })) as JsonRpcSuccessResponse;
    const searchCall = searchResp.result as McpToolCallResult;
    expect(searchCall.isError).toBeUndefined();
    expect(searchCall.content[ZERO]?.text).toBe("=== src/main.ts ===\nL1* export const greeting = 'hello';");

    const readResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "read-1",
      method: "tools/call",
      params: {
        name: "read_lines",
        arguments: {
          items: [{ path: "src/main.ts", startLine: FIRST_LINE_NUMBER, endLine: FIRST_LINE_NUMBER }],
        },
      },
    })) as JsonRpcSuccessResponse;
    const readCall = readResp.result as McpToolCallResult;
    expect(readCall.isError).toBeUndefined();
    expect(readCall.content[ZERO]?.text).toBe("=== src/main.ts [L1-1/1] ===\nL1: export const greeting = 'hello';");

    const diffResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "diff-1",
      method: "tools/call",
      params: { name: "git_diff", arguments: { staged: false } },
    })) as JsonRpcSuccessResponse;
    const diffCall = diffResp.result as McpToolCallResult;
    expect(diffCall.isError).toBeUndefined();
    expect(diffCall.content[ZERO]?.text).toContain("\n+export const greeting = 'hello';");

    const outlineResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "outline-1",
      method: "tools/call",
      params: { name: "outline", arguments: { subpath: "src", glob: "*.ts", includeImports: true } },
    })) as JsonRpcSuccessResponse;
    const outlineCall = outlineResp.result as McpToolCallResult;
    expect(outlineCall.isError).toBeUndefined();
    expect(outlineCall.content[ZERO]?.text).toMatch(/^=== src\/main\.ts \[typescript\] ===/);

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
    expect(secretCall.content[ZERO]?.text).toContain("secret denylist");
  });

  it("returns JSON-RPC error codes for unknown tool, invalid params, unknown method, and invalid request", async () => {
    const ws = await makeWorkspace();
    const dispatcher = await createMcpDispatcher(ws.root);

    const unknownTool = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: UNKNOWN_TOOL_RPC_ID,
      method: "tools/call",
      params: { name: "write_file", arguments: {} },
    })) as JsonRpcErrorResponse;
    expect(unknownTool.error.code).toBe(INVALID_PARAMS);

    const badParams = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: BAD_PARAMS_RPC_ID,
      method: "tools/call",
      params: {
        name: "read_lines",
        arguments: { items: [{ path: "a.txt", ...REVERSED_RANGE }] },
      },
    })) as JsonRpcErrorResponse;
    expect(badParams.error.code).toBe(INVALID_PARAMS);

    const unknownMethod = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: UNKNOWN_METHOD_RPC_ID,
      method: "resources/list",
    })) as JsonRpcErrorResponse;
    expect(unknownMethod.error.code).toBe(METHOD_NOT_FOUND);

    const invalidReq = (await dispatcher.dispatch({
      jsonrpc: "1.0",
      id: INVALID_REQUEST_RPC_ID,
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
      "workspaces",
    ]);
    for (const tool of listResult.tools) {
      if (tool.name === "workspaces") {
        expect(tool.description).toBe("List currently latched workspace names.");
        expect(tool.inputSchema).toEqual({ type: "object", properties: {}, additionalProperties: false });
      } else {
        const selector = tool.inputSchema.properties.workspace;
        expect(selector).toMatchObject({
          type: "string", minLength: ONE, maxLength: MAX_WORKSPACE_NAME_LENGTH,
          pattern: WORKSPACE_NAME_PATTERN,
        });
        const pattern = new RegExp(selector?.pattern ?? "");
        expect("Api_v1.0-2").toMatch(pattern);
        expect("bad/name").not.toMatch(pattern);
        expect("").not.toMatch(pattern);
        expect(tool.inputSchema.required ?? []).not.toContain("workspace");
      }
    }

    const treeDef = listResult.tools.find((tool) => tool.name === "tree");
    expect(treeDef?.inputSchema.properties["glob"]?.type).toBe("string");
    expect(treeDef?.inputSchema.properties["includeStats"]?.type).toBe("boolean");
    expect(treeDef?.inputSchema.properties["includeGit"]?.type).toBe("boolean");

    const searchDef = listResult.tools.find((tool) => tool.name === "search");
    expect(searchDef?.inputSchema.properties["ignoreCase"]).toMatchObject({
      type: "boolean",
      default: false,
    });
    expect(searchDef?.inputSchema.properties["glob"]?.type).toBe("string");
    expect(searchDef?.inputSchema.properties["filesOnly"]?.type).toBe("boolean");

    const readDef = listResult.tools.find((tool) => tool.name === "read_lines");
    expect(readDef?.inputSchema.properties["lineNumbers"]).toMatchObject({ type: "boolean", default: true });
    expect(readDef?.inputSchema.properties["items"]?.items).toMatchObject({
      properties: {
        symbol: { type: "string" },
        endLine: {
          type: "integer",
          minimum: FIRST_LINE_NUMBER,
          description: expect.stringMatching(/clamps to EOF/i),
        },
      },
    });
    const diffDef = listResult.tools.find((tool) => tool.name === "git_diff");
    expect(diffDef?.inputSchema.properties["commit"]?.type).toBe("string");
    expect(diffDef?.inputSchema.properties["baseRef"]?.type).toBe("string");
    expect(diffDef?.inputSchema.properties["statOnly"]?.type).toBe("boolean");
    expect(diffDef?.inputSchema.properties["includeUntracked"]).toMatchObject({
      type: "boolean",
      default: false,
      description: expect.stringMatching(/synthetic.*untracked|untracked.*synthetic/i),
    });

    const outlineDef = listResult.tools.find((tool) => tool.name === "outline");
    expect(outlineDef?.description).toMatch(/Luau/);
    expect(outlineDef?.description).toMatch(/Markdown.*\.md.*\.markdown/);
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
    expect(validTreeCall.content[ZERO]?.text).toContain("1 line");
    expect(validTreeCall.content[ZERO]?.text).toMatch(/\n\[git\]\nbranch=\S+ head=\S+\nrecent:\n\w+ initial$/);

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
      params: { name: "git_diff", arguments: { extra: ONE } },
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

    const badIncludeUntrackedType = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-diff-7",
      method: "tools/call",
      params: {
        name: "git_diff",
        arguments: { includeUntracked: "true" },
      },
    })) as JsonRpcErrorResponse;
    expect(badIncludeUntrackedType.error.code).toBe(INVALID_PARAMS);

    const stagedAndUntracked = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-diff-8",
      method: "tools/call",
      params: {
        name: "git_diff",
        arguments: { staged: true, includeUntracked: true },
      },
    })) as JsonRpcErrorResponse;
    expect(stagedAndUntracked.error.code).toBe(INVALID_PARAMS);

    const commitAndUntracked = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-diff-9",
      method: "tools/call",
      params: {
        name: "git_diff",
        arguments: { commit: "HEAD", includeUntracked: true },
      },
    })) as JsonRpcErrorResponse;
    expect(commitAndUntracked.error.code).toBe(INVALID_PARAMS);

    await writeWorkspaceFile(ws.root, "src/fresh.ts", "export const fresh = 1;\n");
    const includeUntrackedResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "diff-untracked-1",
      method: "tools/call",
      params: {
        name: "git_diff",
        arguments: { includeUntracked: true },
      },
    })) as JsonRpcSuccessResponse;
    const includeUntrackedCall = includeUntrackedResp.result as McpToolCallResult;
    expect(includeUntrackedCall.isError).toBeUndefined();
    const includeUntrackedText = includeUntrackedCall.content[ZERO]?.text ?? "";
    expect(includeUntrackedText).toContain("[includeUntracked]");
    expect(includeUntrackedText).toContain("diff --git a/src/fresh.ts b/src/fresh.ts");
    expect(includeUntrackedText).toContain("new file mode 100644");
    expect(includeUntrackedText).toContain("@@ -0,0 +1,1 @@");
    expect(includeUntrackedText).toContain("+export const fresh = 1;");
    expect(includeUntrackedText).not.toContain("\nuntracked:");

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

    const badSearchIgnoreCase = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "bad-search-ignore-case",
      method: "tools/call",
      params: {
        name: "search",
        arguments: { pattern: "ok", ignoreCase: "yes" },
      },
    })) as JsonRpcErrorResponse;
    expect(badSearchIgnoreCase.error.code).toBe(INVALID_PARAMS);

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
        arguments: { maxFiles: ZERO },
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
    expect(searchFilesOnlyCall.content[ZERO]?.text).toBe("src/index.ts (1 match, first L1)");

    const searchIgnoreCaseResp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "search-ignore-case",
      method: "tools/call",
      params: {
        name: "search",
        arguments: { pattern: "OK", ignoreCase: true, subpath: "src/index.ts" },
      },
    })) as JsonRpcSuccessResponse;
    const searchIgnoreCaseCall = searchIgnoreCaseResp.result as McpToolCallResult;
    expect(searchIgnoreCaseCall.isError).toBeUndefined();
    expect(searchIgnoreCaseCall.content[ZERO]?.text).toBe(
      "=== src/index.ts ===\nL1* export const ok = true;",
    );
  });

  it("keeps a plain-text read and its continuation within DEFAULT_RESPONSE_BYTE_BUDGET", async () => {
    const ws = await makeWorkspace();
    const longLine = "y".repeat(LONG_LINE_LENGTH);
    const largeLines = Array.from(
      { length: LARGE_FILE_LINES },
      (_, index) => `L${String(index + FIRST_LINE_NUMBER).padStart(LINE_LABEL_WIDTH, "0")}:${longLine}`,
    );
    await writeWorkspaceFile(ws.root, "large.txt", largeLines.join("\n"));

    const dispatcher = await createMcpDispatcher(ws.root);

    const resp = (await dispatcher.dispatch({
      jsonrpc: JSON_RPC_VERSION,
      id: "compact-1",
      method: "tools/call",
      params: {
        name: "read_lines",
        arguments: {
          items: [{ path: "large.txt", startLine: FIRST_LINE_NUMBER, endLine: LARGE_FILE_LINES }],
        },
      },
    })) as JsonRpcSuccessResponse;

    const callResult = resp.result as McpToolCallResult;
    expect(callResult.isError).toBeUndefined();
    const text = callResult.content[ZERO]?.text ?? "";
    expect(text).toMatch(/^=== large\.txt \[L1-\d+\/350 nextStartLine=\d+\] ===\nL1: L001:/);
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
