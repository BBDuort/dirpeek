import { describe, expect, it } from "vitest";
import { ONE, ZERO } from "../src/constants.js";
import { extractOutlineSymbols } from "../src/tools/outline/index.js";

const TWO = 2;
const FOUR = 4;
const FIVE = 5;
const SEVEN = 7;
const EIGHT = 8;
const NINE = 9;
const TEN = 10;
const THIRTEEN = 13;
const FOURTEEN = 14;

describe("outline declaration ranges", () => {
  it("keeps semicolon-free aliases and expression arrows separate from the next body", () => {
    const source = [
      "type Id = string",
      "const make = () => 42",
      "class Service {",
      "  callback = () => 'value'",
      "  next() {}",
      "}",
    ];
    const symbols = extractOutlineSymbols(source.join("\n"), "typescript");
    expect(symbols.map(({ signature, endLine }) => [signature, endLine])).toEqual([
      ["type Id = string", undefined],
      ["const make = () =>", undefined],
      ["class Service", source.length],
      ["callback = () =>", undefined],
      ["next()", FIVE],
    ]);
  });

  it("tracks the actual body after a default parameter and an inline return type", () => {
    const source = [
      "export async function executeGitDiffTool(",
      "  fence: WorkspaceFence,",
      "  input: GitDiffToolInput = {},",
      "): Promise<GitDiffToolOutput> {",
      "  if (input) { return { ...input }; }",
      "  throw new Error();",
      "}",
      "export function truncateTextAtLineBoundary(",
      "  text: string,",
      "  maxBytes: number,",
      "): { readonly text: string; readonly truncated: boolean } {",
      "  return { text, truncated: false };",
      "}",
    ];
    const symbols = extractOutlineSymbols(source.join("\n"), "typescript");
    expect(symbols).toEqual([
      {
        name: "executeGitDiffTool",
        kind: "function",
        line: ONE,
        endLine: SEVEN,
        signature: "export async function executeGitDiffTool(fence: WorkspaceFence, input: GitDiffToolInput = {}): Promise<GitDiffToolOutput>",
      },
      {
        name: "truncateTextAtLineBoundary",
        kind: "function",
        line: EIGHT,
        endLine: THIRTEEN,
        signature: "export function truncateTextAtLineBoundary(text: string, maxBytes: number): { readonly text: string; readonly truncated: boolean }",
      },
    ]);
  });

  it("ignores generic constraints, nested parameter defaults and multiline object types inside classes", () => {
    const source = [
      "class Box<T extends { id: number }",
      "> {",
      "  read<U extends { field: string }>(",
      "    input: Partial<U> = {},",
      "  ): {",
      "    readonly a: { text: string };",
      "  } {",
      "    return hidden;",
      "  }",
      "  next = (value = {}): Promise<{ a: string }> => {",
      "    return hidden;",
      "  };",
      "}",
    ];
    const symbols = extractOutlineSymbols(source.join("\n"), "typescript");
    expect(symbols).toMatchObject([
      { name: "Box", endLine: THIRTEEN },
      {
        name: "read",
        parent: "Box",
        signature: "read<U extends { field: string }>(input: Partial<U> = {}): { readonly a: { text: string }; }",
        endLine: NINE,
      },
      { name: "next", parent: "Box", line: TEN, endLine: source.length - ONE },
    ]);
    expect(JSON.stringify(symbols)).not.toContain("hidden");
  });

  it("ignores braces in JavaScript defaults and C++ initializers", () => {
    const js = ["function f(", "  { a } = {},", ") {", "  return a;", "}"];
    const cpp = ["int f(", "  Options o = {}", ") {", "  return o.value;", "}"];
    expect(extractOutlineSymbols(js.join("\n"), "javascript")[ZERO]).toMatchObject({
      signature: "function f({ a } = {})",
      endLine: FIVE,
    });
    expect(extractOutlineSymbols(cpp.join("\n"), "cpp")[ZERO]).toMatchObject({
      signature: "int f(Options o = {})",
      endLine: FIVE,
    });
  });

  it("skips braces in Go parameters, anonymous results and Rust const generics", () => {
    const go = ["func get(", "  arg interface{},", ") struct { value int } {", "  panic(arg)", "}"];
    const rust = ["fn get<const N: usize = { 1 }", ">() {", "  run();", "}"];
    expect(extractOutlineSymbols(go.join("\n"), "go")[ZERO]?.endLine).toBe(FIVE);
    expect(extractOutlineSymbols(rust.join("\n"), "rust")[ZERO]?.endLine).toBe(FOUR);
  });

  it("matches nested Luau statements, loops and anonymous functions without counting literals", () => {
    const source = [
      "function Service:run()",
      "  local function inner()",
      "    if ready then",
      "      for i = 1, n do",
      "        while active do repeat tick() until done end",
      "      end",
      "    elseif other then do step() end end",
      "  end",
      "  local cb = function() return 'end if do' end -- end",
      "  local msg = [[ repeat function ]]",
      "  local value = if ready then true else false",
      "  inner()",
      "end",
      "function Service.done() return true end",
    ];
    const symbols = extractOutlineSymbols(source.join("\n"), "luau");
    expect(symbols).toMatchObject([
      { name: "run", kind: "method", line: ONE, endLine: THIRTEEN, parent: "Service" },
      { name: "inner", line: TWO, endLine: EIGHT },
      { name: "done", line: FOURTEEN, endLine: FOURTEEN, parent: "Service" },
    ]);
  });
});
