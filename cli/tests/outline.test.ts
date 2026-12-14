import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  MAX_GLOB_PATTERN_LENGTH,
  MAX_OUTLINE_SYMBOLS_PER_FILE,
  type OutlineSymbol,
} from "@dirpeek/shared";
import { afterEach, describe, expect, it } from "vitest";
import { InvalidParamsError, SecurityFenceError } from "../src/errors.js";
import { createWorkspaceFence } from "../src/security/workspaceFence.js";
import { compileGlobMatcher, validateGlobPattern } from "../src/tools/glob.js";
import { executeOutlineTool, extractOutlineSymbols } from "../src/tools/outline/index.js";
import {
  createTempWorkspace,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const ZERO = 0;
const ONE = 1;
const TWO = 2;
const THREE = 3;
const FOUR = 4;
const FIVE = 5;
const SIX = 6;
const SEVEN = 7;
const EIGHT = 8;
const NINE = 9;
const TEN = 10;
const ELEVEN = 11;
const TWELVE = 12;
const THIRTEEN = 13;
const FOURTEEN = 14;
const FIFTEEN = 15;
const SEVENTEEN = 17;
const EIGHTEEN = 18;
const NINETEEN = 19;
const TWENTY = 20;
const TWENTY_TWO = 22;
const TWENTY_FIVE = 25;
const OVER_GLOB_LIMIT_EXTRA = 1;
const SMALL_MAX_FILES = 2;
const BULK_FILE_COUNT = 5;
const SYMBOL_OVERFLOW_EXTRA = 15;
const BUDGET_TEST_FILE_COUNT = 16;
const BUDGET_FUNCTIONS_PER_FILE = 30;
const LONG_PARAM_WIDTH = 90;
const BINARY_NULL_BYTES = [65, 66, 0, 67, 68];
const PNG_HEADER_BYTES = [137, 80, 78, 71, 0, 1];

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
  const ws = await createTempWorkspace("dirpeek-outline-");
  workspaces.push(ws);
  return ws;
}

function findSymbol(
  symbols: readonly OutlineSymbol[],
  name: string,
  kind?: OutlineSymbol["kind"],
): OutlineSymbol | undefined {
  return symbols.find(
    (sym) => sym.name === name && (kind === undefined || sym.kind === kind),
  );
}

describe("POSIX glob matcher", () => {
  it("matches basename, nested path, globstar, single-char, and brace patterns", () => {
    const tsOnly = compileGlobMatcher("*.ts");
    expect(tsOnly.matches("index.ts")).toBe(true);
    expect(tsOnly.matches("cli/src/tools/search.ts")).toBe(true);
    expect(tsOnly.matches("cli/src/App.tsx")).toBe(false);

    const pyTree = compileGlobMatcher("src/**/*.py");
    expect(pyTree.matches("src/main.py")).toBe(true);
    expect(pyTree.matches("src/a/b/c.py")).toBe(true);
    expect(pyTree.matches("tests/main.py")).toBe(false);
    expect(pyTree.matches("src/main.pyc")).toBe(false);

    const braces = compileGlobMatcher("*.{ts,tsx}");
    expect(braces.matches("src/App.tsx")).toBe(true);
    expect(braces.matches("src/index.ts")).toBe(true);
    expect(braces.matches("src/index.js")).toBe(false);

    const singleChar = compileGlobMatcher("src/?.ts");
    expect(singleChar.matches("src/a.ts")).toBe(true);
    expect(singleChar.matches("src/ab.ts")).toBe(false);

    const rootOnly = compileGlobMatcher("./*.ts");
    expect(rootOnly.matches("root.ts")).toBe(true);
    expect(rootOnly.matches("src/nested.ts")).toBe(false);
  });

  it("rejects empty, whitespace, over-length, control-char, and malformed brace globs", () => {
    expect(() => validateGlobPattern("")).toThrow(InvalidParamsError);
    expect(() => validateGlobPattern("   ")).toThrow(InvalidParamsError);
    expect(() => validateGlobPattern("*.ts\u0000")).toThrow(InvalidParamsError);
    expect(() => validateGlobPattern("src/*.ts\n")).toThrow(InvalidParamsError);
    expect(() =>
      validateGlobPattern("a".repeat(MAX_GLOB_PATTERN_LENGTH + OVER_GLOB_LIMIT_EXTRA)),
    ).toThrow(InvalidParamsError);
    expect(() => validateGlobPattern("*.{ts")).toThrow(InvalidParamsError);
    expect(() => validateGlobPattern("*.ts}")).toThrow(InvalidParamsError);
    expect(() => validateGlobPattern("*.{}")).toThrow(InvalidParamsError);
    expect(() => validateGlobPattern("*.{ts,}")).toThrow(InvalidParamsError);
    expect(() => validateGlobPattern("*.{a,{b,c}}")).toThrow(InvalidParamsError);
  });
});

describe("outline read-only tool", () => {
  it("extracts TypeScript, TSX, and JavaScript declarations with 1-based lines, parent methods, ignored comments, and zero bodies", async () => {
    const ws = await makeWorkspace();
    const tsBodySecret = "UNIQUE_TS_BODY_SHOULD_NEVER_APPEAR";
    const content = [
      "// export function commentedOut() { return 1; }",
      "/* class BlockCommented { run() {} } */",
      'const template = `function insideString() { return 2; }`;',
      "export interface ButtonProps {",
      "  label: string;",
      "}",
      "export type ButtonVariant = 'primary' | 'secondary';",
      "export enum ButtonSize {",
      "  Small = 'sm',",
      "}",
      "export const Button = ({ label }: ButtonProps): string => {",
      `  const hidden = "${tsBodySecret}";`,
      "  return label + hidden;",
      "};",
      "export async function loadUser(id: string): Promise<string> {",
      `  return id + "${tsBodySecret}";`,
      "}",
      "export class UserService {",
      "  constructor(private readonly baseUrl: string) {}",
      "  async fetchOne(id: string): Promise<string> {",
      `    return this.baseUrl + id + "${tsBodySecret}";`,
      "  }",
      "}",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "src/component.tsx", content);

    const fence = await createWorkspaceFence(ws.root);
    const result = await executeOutlineTool(fence, { subpath: "src/component.tsx" });

    expect(result.fileCount).toBe(ONE);
    expect(result.skippedFiles).toBe(ZERO);
    expect(result.truncated).toBe(false);

    expect(result.outline).toContain("[typescript] ===");
    const symbols = extractOutlineSymbols(content, "typescript");

    expect(findSymbol(symbols, "commentedOut")).toBeUndefined();
    expect(findSymbol(symbols, "BlockCommented")).toBeUndefined();
    expect(findSymbol(symbols, "insideString")).toBeUndefined();

    expect(findSymbol(symbols, "ButtonProps", "interface")?.line).toBe(FOUR);
    expect(findSymbol(symbols, "ButtonVariant", "type")?.line).toBe(SEVEN);
    expect(findSymbol(symbols, "ButtonSize", "enum")?.line).toBe(EIGHT);
    expect(findSymbol(symbols, "Button", "function")?.line).toBe(ELEVEN);
    expect(findSymbol(symbols, "loadUser", "function")?.line).toBe(FIFTEEN);
    expect(findSymbol(symbols, "UserService", "class")?.line).toBe(EIGHTEEN);

    const ctor = findSymbol(symbols, "constructor", "method");
    expect(ctor?.parent).toBe("UserService");
    expect(ctor?.line).toBe(NINETEEN);

    const fetchOne = findSymbol(symbols, "fetchOne", "method");
    expect(fetchOne?.parent).toBe("UserService");
    expect(fetchOne?.line).toBe(TWENTY);

    expect(JSON.stringify(result)).not.toContain(tsBodySecret);
  });

  it("extracts Python classes, indented methods with parent attribution, and top-level defs while ignoring comments and docstrings", async () => {
    const ws = await makeWorkspace();
    const pyBodySecret = "UNIQUE_PY_BODY_SHOULD_NEVER_APPEAR";
    const content = [
      "# def commented_fn(): pass",
      '"""',
      "class FakeDocstringClass:",
      "    def fake_method(self): pass",
      '"""',
      "async def fetch_items(limit: int = 10) -> list[str]:",
      `    secret = "${pyBodySecret}"`,
      "    return [secret]",
      "",
      "class Repository:",
      "    def __init__(self, path: str) -> None:",
      `        self.secret = "${pyBodySecret}"`,
      "",
      "    async def find(self, key: str) -> str:",
      `        return "${pyBodySecret}"`,
      "",
      "def single_line(x: int) -> int: return x + 1",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "app.py", content);

    const fence = await createWorkspaceFence(ws.root);
    const result = await executeOutlineTool(fence, { subpath: "app.py" });

    expect(result.fileCount).toBe(ONE);
    expect(result.outline).toContain("[python] ===");
    const symbols = extractOutlineSymbols(content, "python");

    expect(findSymbol(symbols, "commented_fn")).toBeUndefined();
    expect(findSymbol(symbols, "FakeDocstringClass")).toBeUndefined();
    expect(findSymbol(symbols, "fake_method")).toBeUndefined();

    expect(findSymbol(symbols, "fetch_items", "function")?.line).toBe(SIX);
    expect(findSymbol(symbols, "Repository", "class")?.line).toBe(TEN);

    const initSym = findSymbol(symbols, "__init__", "method");
    expect(initSym?.parent).toBe("Repository");
    expect(initSym?.line).toBe(ELEVEN);

    const findSym = findSymbol(symbols, "find", "method");
    expect(findSym?.parent).toBe("Repository");
    expect(findSym?.line).toBe(FOURTEEN);

    const singleLine = findSymbol(symbols, "single_line", "function");
    expect(singleLine?.line).toBe(SEVENTEEN);
    expect(singleLine?.signature).toBe("def single_line(x: int) -> int");
    expect(singleLine?.signature).not.toContain("return x + 1");
    expect(JSON.stringify(result)).not.toContain(pyBodySecret);
  });

  it("extracts Rust structs, enums, traits, types, impls, methods with parent attribution, and handles lifetimes and nested comments", async () => {
    const ws = await makeWorkspace();
    const rsBodySecret = "UNIQUE_RUST_BODY_SHOULD_NEVER_APPEAR";
    const content = [
      "/* outer /* nested fn ignored_nested() {} */ still comment */",
      "// pub fn ignored_line() {}",
      "pub type AliasId = u64;",
      "pub struct Store<'a> {",
      "    name: &'a str,",
      "}",
      "pub enum Status {",
      "    Ready,",
      "}",
      "pub trait Runner {",
      "    fn execute(&self) -> bool;",
      "}",
      "impl<'a> Store<'a> {",
      "    pub async fn load(&self, key: &'a str) -> String {",
      `        let _s = r#"${rsBodySecret} fn fake_in_raw() {}"#;`,
      "        key.to_string()",
      "    }",
      "}",
      "impl<'a> Runner for Store<'a> {",
      "    fn execute(&self) -> bool {",
      `        let _ = "${rsBodySecret}";`,
      "        true",
      "    }",
      "}",
      "pub fn top_helper() -> usize { 42 }",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "src/lib.rs", content);

    const fence = await createWorkspaceFence(ws.root);
    const result = await executeOutlineTool(fence, { subpath: "src/lib.rs" });

    expect(result.fileCount).toBe(ONE);
    expect(result.outline).toContain("[rust] ===");
    const symbols = extractOutlineSymbols(content, "rust");

    expect(findSymbol(symbols, "ignored_nested")).toBeUndefined();
    expect(findSymbol(symbols, "ignored_line")).toBeUndefined();
    expect(findSymbol(symbols, "fake_in_raw")).toBeUndefined();

    expect(findSymbol(symbols, "AliasId", "type")?.line).toBe(THREE);
    expect(findSymbol(symbols, "Store", "struct")?.line).toBe(FOUR);
    expect(findSymbol(symbols, "Status", "enum")?.line).toBe(SEVEN);
    expect(findSymbol(symbols, "Runner", "trait")?.line).toBe(TEN);

    const traitMethod = findSymbol(symbols, "execute", "method");
    expect(traitMethod?.parent).toBe("Runner");
    expect(traitMethod?.line).toBe(ELEVEN);

    const loadMethod = findSymbol(symbols, "load", "method");
    expect(loadMethod?.parent).toBe("Store");
    expect(loadMethod?.line).toBe(FOURTEEN);

    const implMethods = symbols.filter(
      (sym) => sym.name === "execute" && sym.kind === "method",
    );
    expect(implMethods.some((sym) => sym.parent === "Store" && sym.line === TWENTY)).toBe(true);

    const helper = findSymbol(symbols, "top_helper", "function");
    expect(helper?.line).toBe(TWENTY_FIVE);
    expect(helper?.signature).toBe("pub fn top_helper() -> usize");
    expect(JSON.stringify(result)).not.toContain(rsBodySecret);
  });

  it("extracts Luau functions, local functions, module methods, and types while ignoring Lua comments", async () => {
    const ws = await makeWorkspace();
    const luauBodySecret = "UNIQUE_LUAU_BODY_SHOULD_NEVER_APPEAR";
    const content = [
      "-- function commented_out()",
      "--[[",
      "function block_commented()",
      "end",
      "]]",
      "export type Config = {",
      "  enabled: boolean,",
      "}",
      "type InternalId = string",
      "local function helper(x: number): number",
      `  local s = "${luauBodySecret}"`,
      "  return x",
      "end",
      "function Service.create(cfg: Config)",
      `  return "${luauBodySecret}"`,
      "end",
      "function Service:start(port: number): boolean return true end",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "src/module.luau", content);

    const fence = await createWorkspaceFence(ws.root);
    const result = await executeOutlineTool(fence, { subpath: "src/module.luau" });

    expect(result.fileCount).toBe(ONE);
    expect(result.outline).toContain("[luau] ===");
    const symbols = extractOutlineSymbols(content, "luau");

    expect(findSymbol(symbols, "commented_out")).toBeUndefined();
    expect(findSymbol(symbols, "block_commented")).toBeUndefined();

    expect(findSymbol(symbols, "Config", "type")?.line).toBe(SIX);
    expect(findSymbol(symbols, "InternalId", "type")?.line).toBe(NINE);
    expect(findSymbol(symbols, "helper", "function")?.line).toBe(TEN);

    const createFn = findSymbol(symbols, "create", "function");
    expect(createFn?.parent).toBe("Service");
    expect(createFn?.line).toBe(FOURTEEN);

    const startMethod = findSymbol(symbols, "start", "method");
    expect(startMethod?.parent).toBe("Service");
    expect(startMethod?.line).toBe(SEVENTEEN);
    expect(startMethod?.signature).toBe("function Service:start(port: number): boolean");
    expect(startMethod?.signature).not.toContain("return true");
    expect(JSON.stringify(result)).not.toContain(luauBodySecret);
  });

  it("extracts Go functions, receiver methods, structs, interfaces, and grouped types", async () => {
    const ws = await makeWorkspace();
    const goBodySecret = "UNIQUE_GO_BODY_SHOULD_NEVER_APPEAR";
    const content = [
      "package main",
      "// func Commented() {}",
      "type Server struct {",
      "  Port int",
      "}",
      "type Handler interface {",
      "  Handle() error",
      "}",
      "type (",
      "  ID string",
      "  Metrics struct {",
      "    Count int",
      "  }",
      ")",
      "func NewServer(port int) *Server {",
      `  _ = "${goBodySecret}"`,
      "  return &Server{Port: port}",
      "}",
      "func (s *Server) Start(ctx string) error {",
      `  _ = \`${goBodySecret}\``,
      "  return nil",
      "}",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "server.go", content);

    const fence = await createWorkspaceFence(ws.root);
    const result = await executeOutlineTool(fence, { subpath: "server.go" });

    expect(result.fileCount).toBe(ONE);
    expect(result.outline).toContain("[go] ===");
    const symbols = extractOutlineSymbols(content, "go");

    expect(findSymbol(symbols, "Commented")).toBeUndefined();
    expect(findSymbol(symbols, "Server", "struct")?.line).toBe(THREE);
    expect(findSymbol(symbols, "Handler", "interface")?.line).toBe(SIX);
    expect(findSymbol(symbols, "ID", "type")?.line).toBe(TEN);
    expect(findSymbol(symbols, "Metrics", "struct")?.line).toBe(ELEVEN);
    expect(findSymbol(symbols, "NewServer", "function")?.line).toBe(FIFTEEN);

    const startMethod = findSymbol(symbols, "Start", "method");
    expect(startMethod?.parent).toBe("Server");
    expect(startMethod?.line).toBe(NINETEEN);
    expect(JSON.stringify(result)).not.toContain(goBodySecret);
  });

  it("extracts C and C++ namespaces, classes, structs, enums, typedefs, and functions while excluding control-flow keywords", async () => {
    const ws = await makeWorkspace();
    const cppBodySecret = "UNIQUE_CPP_BODY_SHOULD_NEVER_APPEAR";
    const content = [
      "#include <string>",
      "typedef unsigned long ulong_t;",
      "namespace core {",
      "enum class Mode { Fast, Safe };",
      "struct Config {",
      "  int timeout;",
      "};",
      "class Engine {",
      "public:",
      "  int run(int x) {",
      "    if (x > 0) {",
      "      for (int i = 0; i < x; ++i) {",
      "        while (false) {}",
      "      }",
      "    }",
      "    switch (x) { default: break; }",
      `    const char* s = "${cppBodySecret}";`,
      "    return x;",
      "  }",
      "};",
      "}",
      "int compute_sum(int a, int b)",
      "{",
      `  const char* hidden = "${cppBodySecret}";`,
      "  return a + b;",
      "}",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "engine.cpp", content);

    const fence = await createWorkspaceFence(ws.root);
    const result = await executeOutlineTool(fence, { subpath: "engine.cpp" });

    expect(result.fileCount).toBe(ONE);
    expect(result.outline).toContain("[cpp] ===");
    const symbols = extractOutlineSymbols(content, "cpp");

    expect(findSymbol(symbols, "ulong_t", "type")?.line).toBe(TWO);
    expect(findSymbol(symbols, "core", "namespace")?.line).toBe(THREE);
    expect(findSymbol(symbols, "Mode", "enum")?.line).toBe(FOUR);
    expect(findSymbol(symbols, "Config", "struct")?.line).toBe(FIVE);
    expect(findSymbol(symbols, "Engine", "class")?.line).toBe(EIGHT);

    const runMethod = findSymbol(symbols, "run", "method");
    expect(runMethod?.parent).toBe("Engine");
    expect(runMethod?.line).toBe(TEN);

    const sumFn = findSymbol(symbols, "compute_sum", "function");
    expect(sumFn?.line).toBe(TWENTY_TWO);

    expect(findSymbol(symbols, "if")).toBeUndefined();
    expect(findSymbol(symbols, "for")).toBeUndefined();
    expect(findSymbol(symbols, "while")).toBeUndefined();
    expect(findSymbol(symbols, "switch")).toBeUndefined();
    expect(findSymbol(symbols, "return")).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(cppBodySecret);
  });

  it("skips .d.ts during directory walks, allows explicit .d.ts targeting, blocks secrets/ignored/binary files, and applies glob scoping", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, ".gitignore", "ignored.ts\n");
    await writeWorkspaceFile(ws.root, ".env", "SECRET=1\n");
    await writeWorkspaceFile(ws.root, "ignored.ts", "export function hiddenIgnored() {}\n");
    await writeWorkspaceFile(ws.root, "src/types.d.ts", "export declare function typedApi(): void;\n");
    await writeWorkspaceFile(ws.root, "src/app.ts", "export function realApp() {}\n");
    await writeWorkspaceFile(ws.root, "src/notes.md", "# Heading\n");
    await writeWorkspaceFile(ws.root, "src/logo.png", Buffer.from(PNG_HEADER_BYTES));
    await writeWorkspaceFile(ws.root, "src/spoofed.ts", Buffer.from(BINARY_NULL_BYTES));

    const fence = await createWorkspaceFence(ws.root);

    const walkResult = await executeOutlineTool(fence, {});
    const appOutline = "=== src/app.ts [typescript] ===\nL1 export function realApp()";
    expect(walkResult.outline).toBe(`${appOutline}\n=== src/notes.md [markdown] ===\nL1 # Heading`);
    expect(walkResult.fileCount).toBe(TWO);
    expect(walkResult.skippedFiles).toBe(FOUR);
    const serializedWalk = JSON.stringify(walkResult);
    expect(serializedWalk).not.toContain(".env");
    expect(serializedWalk).not.toContain("ignored.ts");
    expect(serializedWalk).not.toContain("types.d.ts");
    expect(serializedWalk).not.toContain("spoofed.ts");

    const explicitDts = await executeOutlineTool(fence, { subpath: "src/types.d.ts" });
    expect(explicitDts.fileCount).toBe(ONE);
    expect(explicitDts.skippedFiles).toBe(ZERO);
    expect(explicitDts.outline).toBe("=== src/types.d.ts [typescript] ===\nL1 export declare function typedApi(): void");

    const globFiltered = await executeOutlineTool(fence, { glob: "src/**/*.ts" });
    expect(globFiltered.outline).toBe(appOutline);
    expect(globFiltered.skippedFiles).toBe(TWO);

    await expect(
      executeOutlineTool(fence, { subpath: ".env" }),
    ).rejects.toBeInstanceOf(SecurityFenceError);

    await expect(
      executeOutlineTool(fence, { subpath: "ignored.ts" }),
    ).rejects.toBeInstanceOf(SecurityFenceError);
  });

  it("enforces maxFiles, MAX_OUTLINE_SYMBOLS_PER_FILE, and DEFAULT_RESPONSE_BYTE_BUDGET truncation", async () => {
    const ws = await makeWorkspace();
    for (let index = ONE; index <= BULK_FILE_COUNT; index += ONE) {
      await writeWorkspaceFile(
        ws.root,
        `pkg/file${index}.ts`,
        `export function fn${index}(): number { return ${index}; }\n`,
      );
    }

    const manySymbolsLines: string[] = [];
    const totalSymbols = MAX_OUTLINE_SYMBOLS_PER_FILE + SYMBOL_OVERFLOW_EXTRA;
    for (let index = ONE; index <= totalSymbols; index += ONE) {
      manySymbolsLines.push(`export function sym${index}(): void {}`);
    }
    await writeWorkspaceFile(ws.root, "many.ts", manySymbolsLines.join("\n"));

    const fence = await createWorkspaceFence(ws.root);

    const maxFilesResult = await executeOutlineTool(fence, {
      subpath: "pkg",
      maxFiles: SMALL_MAX_FILES,
    });
    expect(maxFilesResult.fileCount).toBe(SMALL_MAX_FILES);
    expect(maxFilesResult.truncated).toBe(true);
    expect(maxFilesResult.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);

    const symbolCapResult = await executeOutlineTool(fence, { subpath: "many.ts" });
    expect(symbolCapResult.fileCount).toBe(ONE);
    expect(symbolCapResult.truncated).toBe(true);
    expect(symbolCapResult.outline).toContain("=== many.ts [typescript] [truncated] ===");
    expect(symbolCapResult.outline.split("\n").slice(ONE)).toHaveLength(MAX_OUTLINE_SYMBOLS_PER_FILE);

    const budgetWs = await makeWorkspace();
    const paramSuffix = "x".repeat(LONG_PARAM_WIDTH);
    for (let fileIdx = ONE; fileIdx <= BUDGET_TEST_FILE_COUNT; fileIdx += ONE) {
      const lines: string[] = [];
      for (let fnIdx = ONE; fnIdx <= BUDGET_FUNCTIONS_PER_FILE; fnIdx += ONE) {
        lines.push(
          `export function longFunction_${fileIdx}_${fnIdx}(arg_${paramSuffix}: string): Promise<string> { return Promise.resolve(""); }`,
        );
      }
      await writeWorkspaceFile(budgetWs.root, `big/mod_${String(fileIdx).padStart(TWO, "0")}.ts`, lines.join("\n"));
    }

    const budgetFence = await createWorkspaceFence(budgetWs.root);
    const budgetResult = await executeOutlineTool(budgetFence, {
      subpath: "big",
      maxFiles: BUDGET_TEST_FILE_COUNT,
    });
    expect(budgetResult.truncated).toBe(true);
    expect(budgetResult.byteLength).toBe(Buffer.byteLength(JSON.stringify(budgetResult)));
    expect(budgetResult.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
    expect(Buffer.byteLength(JSON.stringify(budgetResult), "utf8")).toBeLessThanOrEqual(
      DEFAULT_RESPONSE_BYTE_BUDGET,
    );
  });

  it("fixes Python multiline params endLine, TS callback false positives, JS regex braces, Go simple type aliases, C++ final specifiers, and Luau single-line zero-body signatures", async () => {
    const ws = await makeWorkspace();
    const luauSecret = "LUAU_SINGLE_LINE_BODY_SECRET";

    const pyContent = [
      "def foo(",
      "  a: int,",
      "  b: int,",
      ") -> int:",
      "  return a + b",
      "",
      "class Calculator:",
      "  def multiply(",
      "    self,",
      "    x: int,",
      "    y: int,",
      "  ) -> int:",
      "    total = x * y",
      "    return total",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "multiline.py", pyContent);

    const tsContent = [
      "const items = [1, 2, 3];",
      "const doubled = items.map((x) => x * 2);",
      "const filtered = items.filter(function (x) { return x > 1; });",
      "export const Foo = (x: number): number => {",
      "  return x * 2;",
      "};",
      "export const run = async <T>(value: T): Promise<T> => {",
      "  return value;",
      "};",
      "const fn = async function(x: number): Promise<number> {",
      "  return x;",
      "};",
      "const inc = x => x + 1;",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "callbacks.ts", tsContent);

    const jsContent = [
      "const reQuant = /foo{1,3}/;",
      "const reUnicode = /\\u{1f600}/u;",
      "const reUnbalanced = /\\{|{/g;",
      "const ratio = a / b + (c + d) / 2;",
      "export function afterRegex(v) {",
      "  return reQuant.test(v) || reUnicode.test(v) || reUnbalanced.test(v) || ratio > 0;",
      "}",
      "export class AfterRegexClass {",
      "  check() {",
      "    return true;",
      "  }",
      "}",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "regex.js", jsContent);

    const goContent = [
      "package domain",
      "type UserID string",
      "type AccountID = int64",
      "func GetUser(id UserID) string {",
      "  return string(id)",
      "}",
      "type (",
      "  SessionID string",
      "  Profile struct {",
      "    Name string",
      "  }",
      ")",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "aliases.go", goContent);

    const cppContent = [
      "struct Base {};",
      "class App final {",
      "public:",
      "  void start() {}",
      "};",
      "struct Box final : Base {",
      "  int value;",
      "};",
      "class API_EXPORT Widget final : public Base {",
      "  void render() {}",
      "};",
    ].join("\n");
    await writeWorkspaceFile(ws.root, "final_types.cpp", cppContent);

    const luauContent = [
      `function M:set(v: number): () self.v = v; local _ = "${luauSecret}" end`,
      `function add(a: number): number return a + 1 end`,
      `function M:parse(s: string): number | string | nil self.last = "${luauSecret}" return nil end`,
      `function M:make(): () -> (number, string) local x = "${luauSecret}" return fn end`,
    ].join("\n");
    await writeWorkspaceFile(ws.root, "single_line.luau", luauContent);

    const fence = await createWorkspaceFence(ws.root);

    const pyResult = await executeOutlineTool(fence, { subpath: "multiline.py" });
    expect(pyResult.outline).toContain("[python]");
    const pySymbols = extractOutlineSymbols(pyContent, "python");
    const fooSym = findSymbol(pySymbols, "foo", "function");
    expect(fooSym?.line).toBe(ONE);
    expect(fooSym?.endLine).toBe(FIVE);
    const calcSym = findSymbol(pySymbols, "Calculator", "class");
    expect(calcSym?.line).toBe(SEVEN);
    expect(calcSym?.endLine).toBe(FOURTEEN);
    const multSym = findSymbol(pySymbols, "multiply", "method");
    expect(multSym?.parent).toBe("Calculator");
    expect(multSym?.line).toBe(EIGHT);
    expect(multSym?.endLine).toBe(FOURTEEN);

    const tsResult = await executeOutlineTool(fence, { subpath: "callbacks.ts" });
    expect(tsResult.outline).toContain("[typescript]");
    const tsSymbols = extractOutlineSymbols(tsContent, "typescript");
    expect(findSymbol(tsSymbols, "doubled")).toBeUndefined();
    expect(findSymbol(tsSymbols, "filtered")).toBeUndefined();
    expect(findSymbol(tsSymbols, "Foo", "function")?.line).toBe(FOUR);
    expect(findSymbol(tsSymbols, "run", "function")?.line).toBe(SEVEN);
    expect(findSymbol(tsSymbols, "fn", "function")?.line).toBe(TEN);
    expect(findSymbol(tsSymbols, "inc", "function")?.line).toBe(THIRTEEN);

    const jsResult = await executeOutlineTool(fence, { subpath: "regex.js" });
    expect(jsResult.outline).toContain("[javascript]");
    const jsSymbols = extractOutlineSymbols(jsContent, "javascript");
    const afterRegexSym = findSymbol(jsSymbols, "afterRegex", "function");
    expect(afterRegexSym?.line).toBe(FIVE);
    expect(afterRegexSym?.endLine).toBe(SEVEN);
    const afterClassSym = findSymbol(jsSymbols, "AfterRegexClass", "class");
    expect(afterClassSym?.line).toBe(EIGHT);
    expect(afterClassSym?.endLine).toBe(TWELVE);
    const checkSym = findSymbol(jsSymbols, "check", "method");
    expect(checkSym?.parent).toBe("AfterRegexClass");
    expect(checkSym?.line).toBe(NINE);

    const goResult = await executeOutlineTool(fence, { subpath: "aliases.go" });
    expect(goResult.outline).toContain("[go]");
    const goSymbols = extractOutlineSymbols(goContent, "go");
    const userIdSym = findSymbol(goSymbols, "UserID", "type");
    expect(userIdSym?.line).toBe(TWO);
    expect(userIdSym?.signature).toBe("type UserID string");
    expect(userIdSym?.signature).not.toContain("AccountID");
    expect(userIdSym?.signature).not.toContain("GetUser");
    const accountIdSym = findSymbol(goSymbols, "AccountID", "type");
    expect(accountIdSym?.line).toBe(THREE);
    expect(accountIdSym?.signature).toBe("type AccountID = int64");
    const sessionIdSym = findSymbol(goSymbols, "SessionID", "type");
    expect(sessionIdSym?.line).toBe(EIGHT);
    expect(sessionIdSym?.signature).toBe("type SessionID string");
    expect(sessionIdSym?.signature).not.toContain("Profile");
    expect(findSymbol(goSymbols, "Profile", "struct")?.line).toBe(NINE);

    const cppResult = await executeOutlineTool(fence, { subpath: "final_types.cpp" });
    expect(cppResult.outline).toContain("[cpp]");
    const cppSymbols = extractOutlineSymbols(cppContent, "cpp");
    expect(findSymbol(cppSymbols, "final")).toBeUndefined();
    const appSym = findSymbol(cppSymbols, "App", "class");
    expect(appSym?.line).toBe(TWO);
    expect(findSymbol(cppSymbols, "start", "method")?.parent).toBe("App");
    const boxSym = findSymbol(cppSymbols, "Box", "struct");
    expect(boxSym?.line).toBe(SIX);
    const widgetSym = findSymbol(cppSymbols, "Widget", "class");
    expect(widgetSym?.line).toBe(NINE);
    expect(findSymbol(cppSymbols, "render", "method")?.parent).toBe("Widget");

    const luauResult = await executeOutlineTool(fence, { subpath: "single_line.luau" });
    expect(luauResult.outline).toContain("[luau]");
    const luauSymbols = extractOutlineSymbols(luauContent, "luau");
    const setSym = findSymbol(luauSymbols, "set", "method");
    expect(setSym?.parent).toBe("M");
    expect(setSym?.signature).toBe("function M:set(v: number): ()");
    expect(setSym?.signature).not.toContain("self.v");
    const addSym = findSymbol(luauSymbols, "add", "function");
    expect(addSym?.signature).toBe("function add(a: number): number");
    expect(addSym?.signature).not.toContain("return");
    const parseSym = findSymbol(luauSymbols, "parse", "method");
    expect(parseSym?.signature).toBe("function M:parse(s: string): number | string | nil");
    expect(parseSym?.signature).not.toContain("self.last");
    const makeSym = findSymbol(luauSymbols, "make", "method");
    expect(makeSym?.signature).toBe("function M:make(): () -> (number, string)");
    expect(makeSym?.signature).not.toContain("local");
    expect(JSON.stringify(luauResult)).not.toContain(luauSecret);
  });
});
