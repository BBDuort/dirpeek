import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  MAX_OUTLINE_IMPORTS_PER_FILE,
  MAX_OUTLINE_SYMBOLS_PER_FILE,
} from "@dirpeek/shared";
import { describe, expect, it } from "vitest";
import { ONE, ZERO } from "../src/constants.js";
import { createWorkspaceFence } from "../src/security/workspaceFence.js";
import { MAX_OUTLINE_IMPORT_CHARS } from "../src/tools/outline/constants.js";
import { executeOutlineTool, extractOutlineSymbols } from "../src/tools/outline/index.js";
import { createTempWorkspace, writeWorkspaceFile } from "./helpers.js";

const MAX_COMPACT_RATIO = 0.45;
const MULTIBYTE_WIDTH = 80;
const BUDGET_FILES = 5;

describe("compact outline text", () => {
  it("formats complete declarations, qualified methods and optional imports in source order", async ({ onTestFinished }) => {
    const ws = await createTempWorkspace("dirpeek-text-");
    onTestFinished(ws.cleanup);
    await writeWorkspaceFile(ws.root, "session.ts", [
      'import { connect } from "./connect";',
      "export class RelaySession {",
      "  open(input = {}): { readonly ok: boolean } {",
      "    return hiddenBody;",
      "  }",
      "}",
      "export const run = () => hiddenBody;",
    ].join("\n"));
    const fence = await createWorkspaceFence(ws.root);
    const result = await executeOutlineTool(fence);
    const expected = [
      "=== session.ts [typescript] ===",
      "L2-6 export class RelaySession",
      "L3-5 method RelaySession.open(input = {}): { readonly ok: boolean }",
      "L7 export const run = () =>",
    ];
    expect(result).toEqual({
      outline: expected.join("\n"),
      fileCount: ONE,
      skippedFiles: ZERO,
      truncated: false,
      byteLength: Buffer.byteLength(JSON.stringify(result)),
    });
    const withImports = await executeOutlineTool(fence, { includeImports: true });
    expected.splice(ONE, ZERO, "imports: ./connect");
    expect(withImports.outline).toBe(expected.join("\n"));
  });

  it("deduplicates dependency targets and ignores comment and string lookalikes", async ({ onTestFinished }) => {
    const ws = await createTempWorkspace("dirpeek-imports-");
    onTestFinished(ws.cleanup);
    const cases = [
      {
        path: "app.tsx",
        source: [
          'import {', '  Widget,', '} from "./widget";',
          'import "style"; export * from "other";',
          'export { Widget } from "./widget";',
          'const dep = require("lib"); // require("fake")',
          'const str = `require("fake")`; require(dynamic);',
        ],
        imports: "./widget, style, other, lib",
      },
      {
        path: "app.jsx",
        source: ["import 'polyfill';", "const c = require('c');", "/* import 'fake' */"],
        imports: "polyfill, c",
      },
      {
        path: "app.py",
        source: ['"""', "import fake", '"""', "import foo as f, bar", "from foo.bar import x", "# import fake"],
        imports: "foo, bar, foo.bar",
      },
      {
        path: "app.rs",
        source: ["use std::fs;", "pub use crate::lib::{A, B};", "mod tools;", "// use fake;"],
        imports: "std::fs, crate::lib::{A, B}, tools",
      },
      {
        path: "app.luau",
        source: [
          "local a = require(script.Parent.A)",
          "local b = require(",
          '  game:GetService("Storage").B',
          ")",
          "local c = require('pkg') -- require(fake)",
        ],
        imports: 'script.Parent.A, game:GetService("Storage").B, pkg',
      },
      {
        path: "app.lua",
        source: ["local a = require('one')", "--[[ require('fake') ]]"],
        imports: "one",
      },
      {
        path: "app.go",
        source: ['import "fmt"', "import (", '  alias "net/http"', '  _ "embed"', '  "fmt"', ")", '// import "fake"'],
        imports: "fmt, net/http, embed",
      },
      {
        path: "app.cpp",
        source: ["#include <vector>", '#include "include/path.h"', "// #include <fake>"],
        imports: "vector, include/path.h",
      },
      { path: "app.c", source: ["#include <stdio.h>"], imports: "stdio.h" },
      {
        path: "app.kt",
        source: [
          "import foo.bar.Baz",
          "import foo.bar.Baz as Alias",
          "import foo.bar.*",
          "/* /* import fake.Nested */ */",
          'val s = """import fake.Raw"""',
        ],
        imports: "foo.bar.Baz, foo.bar.*",
      },
      {
        path: "app.java",
        source: [
          "import java.util.List;",
          "import static java.util.Collections.emptyList;",
          "// import fake.Line;",
          'String s = """import fake.TextBlock;""";',
        ],
        imports: "java.util.List, java.util.Collections.emptyList",
      },
      {
        path: "app.cs",
        source: [
          "global using System;",
          "using static System.Math;",
          "using Alias = Acme.Tools;",
          "using (var x = Open()) {}",
          "using var y = Open();",
          'var s = @"using Fake.Verbatim;";',
        ],
        imports: "System, System.Math, Acme.Tools",
      },
      { path: "empty.ts", source: ["export function test() {}"], imports: "" },
    ];
    const fence = await createWorkspaceFence(ws.root);
    for (const { path, source, imports } of cases) {
      await writeWorkspaceFile(ws.root, path, source.join("\n"));
      const result = await executeOutlineTool(fence, { subpath: path, includeImports: true });
      const summaries = result.outline.split("\n").filter((line) => line.startsWith("imports:"));
      expect(summaries, path).toEqual(imports ? [`imports: ${imports}`] : []);
      expect(result.outline).not.toContain("fake");
      expect(result.truncated).toBe(false);
    }
  });

  it("marks import overflow and keeps the first distinct targets", async ({ onTestFinished }) => {
    const ws = await createTempWorkspace("dirpeek-import-cap-");
    onTestFinished(ws.cleanup);
    const names = Array.from({ length: MAX_OUTLINE_IMPORTS_PER_FILE }, (_, index) => `pkg${index}`);
    const lines = [...names, ...names, "overflow"].map((name) => `import "${name}";`);
    await writeWorkspaceFile(ws.root, "deps.js", lines.join("\n"));
    const fence = await createWorkspaceFence(ws.root);
    expect((await executeOutlineTool(fence)).truncated).toBe(false);
    const result = await executeOutlineTool(fence, { includeImports: true });
    expect(result.truncated).toBe(true);
    expect(result.outline).toBe(`=== deps.js [javascript] [truncated] ===\nimports: ${names.join(", ")}`);
    const longTarget = "x".repeat(MAX_OUTLINE_IMPORT_CHARS + ONE);
    await writeWorkspaceFile(ws.root, "long.ts", `import "${longTarget}";\nimport "ok";`);
    const long = await executeOutlineTool(fence, { subpath: "long.ts", includeImports: true });
    expect(long.truncated).toBe(true);
    expect(long.outline).toBe("=== long.ts [typescript] [truncated] ===\nimports: ok");
  });

  it("uses less than 45 percent of the legacy payload for a page of short symbols", async ({ onTestFinished }) => {
    const ws = await createTempWorkspace("dirpeek-ratio-");
    onTestFinished(ws.cleanup);
    const source = Array.from({ length: MAX_OUTLINE_SYMBOLS_PER_FILE }, (_, index) =>
      `export function fn${index}(value: string) { return value; }`,
    ).join("\n");
    const path = "api.ts";
    const language = "typescript";
    await writeWorkspaceFile(ws.root, path, source);
    const result = await executeOutlineTool(await createWorkspaceFence(ws.root));
    const legacy = {
      files: [{ path, language, symbols: extractOutlineSymbols(source, language), truncated: false }],
      fileCount: ONE,
      skippedFiles: ZERO,
      truncated: false,
      byteLength: ZERO,
    };
    expect(result.truncated).toBe(false);
    expect(result.outline.split("\n")).toHaveLength(MAX_OUTLINE_SYMBOLS_PER_FILE + ONE);
    expect(result.byteLength).toBeLessThan(Buffer.byteLength(JSON.stringify(legacy)) * MAX_COMPACT_RATIO);
  });

  it("fits only whole lines when UTF-8 and JSON escaping exhaust the budget", async ({ onTestFinished }) => {
    const ws = await createTempWorkspace("dirpeek-byte-budget-");
    onTestFinished(ws.cleanup);
    const wide = "界".repeat(MULTIBYTE_WIDTH);
    const source = Array.from({ length: MAX_OUTLINE_SYMBOLS_PER_FILE }, (_, index) =>
      `export function fn${index}(arg = "${wide}") { return hidden; }`,
    ).join("\n");
    for (let index = ZERO; index < BUDGET_FILES; index += ONE) {
      await writeWorkspaceFile(ws.root, `file${index}.ts`, source);
    }
    const result = await executeOutlineTool(await createWorkspaceFence(ws.root));
    expect(result.truncated).toBe(true);
    expect(result.outline).toContain("[truncated]");
    expect(result.outline.endsWith(`"${wide}")`)).toBe(true);
    expect(result.outline).not.toContain("hidden");
    expect(result.byteLength).toBe(Buffer.byteLength(JSON.stringify(result)));
    expect(result.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
  });
});
