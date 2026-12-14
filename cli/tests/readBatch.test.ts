import fs from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  INTERNAL_ERROR,
  INVALID_PARAMS,
  JSON_RPC_VERSION,
  MAX_READ_BATCH_ITEMS,
  MCP_METHOD_TOOLS_CALL,
  TOOL_READ_LINES,
  type McpToolCallResult,
  type ReadLinesItemInput,
} from "@dirpeek/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ERROR_MESSAGE_INTERNAL_WORKSPACE_READ, ONE, ZERO } from "../src/constants.js";
import { InvalidParamsError, SecurityFenceError, ToolExecutionError } from "../src/errors.js";
import { createMcpDispatcher, type McpDispatcher } from "../src/mcp/dispatcher.js";
import { createWorkspaceFence, type WorkspaceFence } from "../src/security/workspaceFence.js";
import * as outline from "../src/tools/outline/index.js";
import { executeReadLinesTool } from "../src/tools/readLines.js";
import { createDirEscapeLink, createTempWorkspace, writeWorkspaceFile } from "./helpers.js";

const source = { path: "app.ts" };
const missing = { path: "missing.ts" };
const secret = { path: ".env" };
const typo = { ...source, symbol: "strat" };
const declaration = "function start() {}";
const validBlock = `=== app.ts [L1-1/1] ===\nL1: ${declaration}`;
const missingBlock = "=== missing.ts [error] ===\nPath not found";
const secretBlock = "=== .env [error] ===\nAccess denied by secret denylist";
let fence: WorkspaceFence;
let dispatcher: McpDispatcher;

function dispatch(items: readonly ReadLinesItemInput[]) {
  return dispatcher.dispatch({
    jsonrpc: JSON_RPC_VERSION,
    id: ONE,
    method: MCP_METHOD_TOOLS_CALL,
    params: { name: TOOL_READ_LINES, arguments: { items } },
  });
}

async function read(...items: ReadLinesItemInput[]): Promise<McpToolCallResult> {
  const response = await dispatch(items);
  if (!response || "error" in response) {
    throw new Error(JSON.stringify(response));
  }
  return response.result as McpToolCallResult;
}

describe("read_lines batch failures", () => {
  beforeEach(async ({ onTestFinished }) => {
    const workspace = await createTempWorkspace("dirpeek-batch-");
    onTestFinished(workspace.cleanup);
    await writeWorkspaceFile(workspace.root, source.path, declaration);
    await writeWorkspaceFile(workspace.root, secret.path, "SECRET=hidden");
    fence = await createWorkspaceFence(workspace.root);
    dispatcher = await createMcpDispatcher(workspace.root);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("preserves successful reads alongside missing or denied files in request order", async () => {
    for (const [item, block] of [[missing, missingBlock], [secret, secretBlock]] as const) {
      const result = await read(source, item);
      expect(result.isError).toBeUndefined();
      expect(result.content[ZERO]?.text).toBe(`${validBlock}\n${block}`);
    }
  });

  it("keeps recovery hints and reuses the outline after a failed lookup", async () => {
    const parse = vi.spyOn(outline, "extractOutlineSymbols");
    const result = await read(typo, { ...source, symbol: "start" });
    expect(parse).toHaveBeenCalledTimes(ONE);
    expect(result.isError).toBeUndefined();
    expect(result.content[ZERO]?.text).toBe([
      "=== app.ts#strat [error] ===",
      'Symbol "strat" not found. Available symbols: start. Use outline or startLine and endLine.',
      "=== app.ts#start [L1-1/1] ===",
      `L1: ${declaration}`,
    ].join("\n"));
  });

  it("marks a complete batch of failures as a tool error and presents every failure", async () => {
    const result = await read(missing, secret);
    expect(result.isError).toBe(true);
    expect(result.content[ZERO]?.text).toBe(`${missingBlock}\n${secretBlock}`);
  });

  it("returns empty denied items without exposing absolute paths or resolved alias targets", async () => {
    const root = fence.canonicalRoot;
    const target = path.join(root, "private");
    await writeWorkspaceFile(target, ".env", "SECRET=hidden");
    await createDirEscapeLink(target, path.join(root, "alias"));
    const alias = { path: "alias/.env" };
    const items = [source, alias, { path: path.join(root, secret.path) }, { path: "../outside" }];
    const batch = await executeReadLinesTool(fence, { items });
    expect(batch.items[ZERO]?.content).toContain(declaration);
    expect(batch.items[ONE]).toEqual({
      ...alias, error: "Access denied by secret denylist", content: "",
      startLine: ZERO, endLine: ZERO, totalLines: ZERO, truncated: false,
    });
    expect(batch.items.slice(ONE).map(item => item.error)).toEqual([
      "Access denied by secret denylist", "Absolute paths are not allowed", "Path traversal segment is not allowed",
    ]);
    const text = (await read(...items)).content[ZERO]?.text;
    expect(text).toContain("=== alias/.env [error] ===");
    expect(text).not.toContain(root);
    expect(text).not.toContain("private");
    expect(text).not.toContain("hidden");
  });

  it("counts an error that cannot fit as pending and leaves the incomplete batch unflagged", async () => {
    const items = [missing, { path: "../" + "é".repeat(DEFAULT_RESPONSE_BYTE_BUDGET) }];
    const batch = await executeReadLinesTool(fence, { items });
    expect(batch).toMatchObject({ truncated: true, remainingItems: ONE });
    expect(batch.byteLength).toBe(Buffer.byteLength(JSON.stringify(batch)));
    expect(batch.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
    const result = await read(...items);
    expect(result.isError).toBeUndefined();
    expect(result.content[ZERO]?.text).toBe(`${missingBlock}\n[truncated; remainingItems=1]`);
  });

  it("preserves single-item exceptions and unwrapped MCP tool errors", async () => {
    for (const [item, failure] of [[secret, SecurityFenceError], [typo, ToolExecutionError]] as const) {
      const error = await executeReadLinesTool(fence, { items: [item] }).catch((cause: Error) => cause);
      expect(error).toBeInstanceOf(failure);
      const result = await read(item);
      expect(result.isError).toBe(true);
      expect(result.content[ZERO]?.text).toBe((error as Error).message);
    }
  });

  it("rejects the entire malformed batch before checking any files", async () => {
    const check = vi.spyOn(fence, "assertReadableTextFile");
    for (const items of [
      [],
      Array.from({ length: MAX_READ_BATCH_ITEMS + ONE }, () => source),
      [missing, { ...typo, startLine: ONE }],
      [source, { ...source, symbol: "bad\nname" }],
      [source, { ...source, startLine: ONE + ONE, endLine: ONE }],
    ]) {
      await expect(executeReadLinesTool(fence, { items })).rejects.toBeInstanceOf(InvalidParamsError);
      expect(await dispatch(items)).toMatchObject({ error: { code: INVALID_PARAMS } });
    }
    expect(check).not.toHaveBeenCalled();
  });

  it("sends unexpected OS failures to the sanitized RPC handler", async () => {
    vi.spyOn(fs, "readFile").mockRejectedValueOnce(new Error(`EACCES: ${fence.canonicalRoot}`));
    expect(await dispatch([missing, source])).toMatchObject({
      error: { code: INTERNAL_ERROR, message: ERROR_MESSAGE_INTERNAL_WORKSPACE_READ },
    });
  });
});
