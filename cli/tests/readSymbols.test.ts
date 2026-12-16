import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  JSON_RPC_VERSION,
  LINE_TRUNCATION_MARKER,
  MAX_LINES_PER_FILE,
  MAX_SYMBOL_HINTS,
  MAX_SYMBOL_QUERY_LENGTH,
  MCP_METHOD_TOOLS_CALL,
  TOOL_GIT_DIFF,
  TOOL_READ_LINES,
  type ToolName,
} from "@dirpeek/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ONE, UTF8_ENCODING, ZERO } from "../src/constants.js";
import { InvalidParamsError, ToolExecutionError } from "../src/errors.js";
import { validateReadLinesInput } from "../src/mcp/schemas.js";
import { extractAuditMetadata } from "../src/relay/audit.js";
import { createWorkspaceFence, type WorkspaceFence } from "../src/security/workspaceFence.js";
import * as outline from "../src/tools/outline/index.js";
import { executeReadLinesTool } from "../src/tools/readLines.js";
import { createTempWorkspace, writeWorkspaceFile } from "./helpers.js";

const TWO = 2;
const THREE = 3;
const FOUR = 4;
const PATH = "app.ts";
const RUN = "Service.run";
const ITEM = { path: PATH, symbol: RUN };
let fence: WorkspaceFence;

describe("read_lines symbol targeting", () => {
  beforeEach(async () => {
    const workspace = await createTempWorkspace("dirpeek-symbol-");
    fence = await createWorkspaceFence(workspace.root);
    return workspace.cleanup;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reuses the canonical file's outline across mixed ranges, functions and methods", async () => {
    const lines = [
      "export function init() {}",
      "class Service {",
      "  run() {",
      "    return init();",
      "  }",
      "}",
      "export function setup(",
      "  options: Options = {},",
      ") {",
      "  return options;",
      "}",
    ];
    await writeWorkspaceFile(fence.canonicalRoot, PATH, lines.join("\r\n"));
    const parse = vi.spyOn(outline, "extractOutlineSymbols");
    const result = await executeReadLinesTool(fence, validateReadLinesInput({
      items: [
        { path: PATH, endLine: ONE },
        { path: PATH, symbol: "init" },
        ITEM,
        { path: "./app.ts", symbol: "setup" },
      ],
    }));
    expect(parse).toHaveBeenCalledTimes(ONE);
    expect(result.truncated).toBe(false);
    expect(result.items[ZERO]).not.toHaveProperty("symbol");
    expect(result.items[ONE]).toMatchObject({ symbol: "init", content: "L1: export function init() {}" });
    expect(result.items[TWO]).toMatchObject({
      ...ITEM,
      startLine: THREE,
      content: "L3:   run() {\nL4:     return init();\nL5:   }",
      truncated: false,
    });
    expect(result.items[THREE]).toMatchObject({
      symbol: "setup",
      endLine: lines.length,
      content: "L7: export function setup(\nL8:   options: Options = {},\nL9: ) {\nL10:   return options;\nL11: }",
    });
    expect(result.byteLength).toBe(Buffer.byteLength(JSON.stringify(result), UTF8_ENCODING));
  });

  it.each([
    ["app.js", "start", "function start(\n  { a } = {},\n) {\n  return a;\n}", ""],
    ["app.py", RUN, "  def run(self):\n    return True", "class Service:\n"],
    ["app.rs", "Service::run", "  fn run(&self) {}", "impl Service {\n"],
    ["app.rs", RUN, "  fn run(&self) {}", "impl Service {\n"],
    ["app.luau", "Service:run", "function Service:run()\n  return true\nend", ""],
    ["app.lua", RUN, "function Service.run() end", ""],
    ["app.go", RUN, "func (s *Service) run() {}", "package main\n"],
    ["app.cpp", "Service::run", "void Service::run() {}", ""],
    ["app.kt", RUN, "  fun run(): Boolean {\n    return true\n  }", "class Service {\n"],
    ["app.java", RUN, "  public void run() {\n  }", "class Service {\n"],
    ["app.cs", RUN, "  public void run() {\n  }", "class Service {\n"],
  ])("returns the raw declaration for %s %s", async (path, symbol, body, prefix) => {
    const suffix =
      path.endsWith(".rs") || path.endsWith(".kt") || path.endsWith(".java") || path.endsWith(".cs")
        ? "\n}"
        : "";
    await writeWorkspaceFile(fence.canonicalRoot, path, prefix + body + suffix);
    const result = await executeReadLinesTool(fence, validateReadLinesInput({
      lineNumbers: false, items: [{ path, symbol }],
    }));
    expect(result.items[ZERO]).toMatchObject({ path, symbol, content: body, truncated: false });
  });

  it("lists qualified candidates with ranges and caps recovery hints without exposing paths or bodies", async () => {
    const functions = Array.from({ length: MAX_SYMBOL_HINTS }, (_, i) => `function f${i}() {}`);
    const lines = ["class A {", "  run() { return privateValue; }", "}", "class B {", "  run() {}", "}"];
    await writeWorkspaceFile(fence.canonicalRoot, PATH, [...lines, ...functions].join("\n"));
    await writeWorkspaceFile(fence.canonicalRoot, "plain.txt", "text");
    const lookup = (symbol: string, path = PATH) => executeReadLinesTool(fence, { items: [{ path, symbol }] });
    await expect(lookup("run")).rejects.toThrow(/Ambiguous.*A\.run L2-2.*B\.run L5-5/);
    const missing = await lookup("absent").catch((error: Error) => error);
    expect(missing).toBeInstanceOf(ToolExecutionError);
    expect(String(missing)).toMatch(/Available symbols: A, A\.run, B, B\.run, f0/);
    expect(String(missing)).not.toContain(`f${MAX_SYMBOL_HINTS - FOUR}`);
    expect(String(missing)).not.toContain(fence.canonicalRoot);
    expect(String(missing)).not.toContain("privateValue");
    await expect(lookup("run", "plain.txt")).rejects.toThrow(/Unsupported.*startLine.*endLine/);
  });

  it("applies the line cap and supports continuation without repeating the symbol selector", async () => {
    const lines = ["function long() {", ...Array<string>(MAX_LINES_PER_FILE).fill(""), "}", "next();"];
    await writeWorkspaceFile(fence.canonicalRoot, PATH, lines.join("\n"));
    const result = await executeReadLinesTool(fence, { items: [{ path: PATH, symbol: "long" }] });
    expect(result.items[ZERO]).toMatchObject({
      startLine: ONE, endLine: MAX_LINES_PER_FILE, nextStartLine: MAX_LINES_PER_FILE + ONE, truncated: true,
    });
    const rest = await executeReadLinesTool(fence, {
      items: [{ path: PATH, startLine: result.items[ZERO]?.nextStartLine, endLine: lines.length - ONE }],
    });
    expect(rest.items[ZERO]?.content).toBe(`L${MAX_LINES_PER_FILE + ONE}: \nL${lines.length - ONE}: }`);
  });

  it.each([true, false])("budgets escaped oversized previews with lineNumbers=%s", async (lineNumbers) => {
    const body = `function huge() { return '${'🚀"'.repeat(DEFAULT_RESPONSE_BYTE_BUDGET)}'; }`;
    await writeWorkspaceFile(fence.canonicalRoot, PATH, body + "\nnext();");
    const result = await executeReadLinesTool(fence, { items: [{ path: PATH, symbol: "huge" }], lineNumbers });
    const [item] = result.items;
    expect(item).toMatchObject({ symbol: "huge", nextStartLine: TWO, lineTruncated: true, oversizedLines: [ONE] });
    expect(item?.content.startsWith(lineNumbers ? "L1: function huge" : "function huge")).toBe(true);
    expect(item?.content.endsWith(LINE_TRUNCATION_MARKER)).toBe(true);
    expect(item?.content).not.toMatch(/[\uD800-\uDFFF]/u);
    expect(result.byteLength).toBe(Buffer.byteLength(JSON.stringify(result), UTF8_ENCODING));
    expect(result.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
  });

  it("rejects malformed selectors and range conflicts before reading files", async () => {
    const invalid = ["", " ", "\t", "a\0b", "a\nb", "a\u0085", "s".repeat(MAX_SYMBOL_QUERY_LENGTH + ONE), null, true];
    for (const symbol of invalid) {
      expect(() => validateReadLinesInput({ items: [{ path: PATH, symbol }] })).toThrow(InvalidParamsError);
    }
    expect(() => validateReadLinesInput({ items: [ITEM], lineNumbers: "false" })).toThrow(InvalidParamsError);
    for (const range of [{ startLine: ONE }, { endLine: ONE }]) {
      const input = { items: [{ ...ITEM, ...range }] };
      expect(() => validateReadLinesInput(input)).toThrow(InvalidParamsError);
      await expect(executeReadLinesTool(fence, input)).rejects.toBeInstanceOf(InvalidParamsError);
    }
  });
});

it("audits only symbol and commit request metadata and discards control-bearing selectors", () => {
  const audit = (name: ToolName, args: object) => extractAuditMetadata({
    jsonrpc: JSON_RPC_VERSION, method: MCP_METHOD_TOOLS_CALL, params: { name, arguments: args },
  }).summary;
  expect(audit(TOOL_READ_LINES, { items: [ITEM], lineNumbers: false })).toBe("app.ts#Service.run lineNumbers=false");
  expect(audit(TOOL_GIT_DIFF, { commit: "HEAD", statOnly: true })).toBe("staged=false commit=HEAD statOnly=true");
  expect(audit(TOOL_READ_LINES, { items: [{ path: PATH, symbol: "run\nforged" }] })).toBe(PATH);
  expect(audit(TOOL_GIT_DIFF, { commit: "HEAD\x1b" })).toBe("staged=false");
});
