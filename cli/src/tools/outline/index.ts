import fs from "node:fs/promises";
import {
  DEFAULT_OUTLINE_MAX_FILES,
  MAX_OUTLINE_FILES,
  MAX_SCANNABLE_FILE_BYTES,
  type OutlineLanguage,
  type OutlineSymbol,
  type OutlineToolInput,
  type OutlineToolOutput,
} from "@dirpeek/shared";
import {
  MIN_OUTLINE_FILES,
  ONE,
  UTF8_ENCODING,
  ZERO,
} from "../../constants.js";
import { assertTextFile, hasBinaryExtension } from "../../security/binaryGuard.js";
import type { WorkspaceFence } from "../../security/workspaceFence.js";
import { clampInteger } from "../bounds.js";
import { compileGlobMatcher, type GlobMatcher } from "../glob.js";
import { extractCppSymbols } from "./extractCpp.js";
import { extractCSharpSymbols } from "./extractCSharp.js";
import { extractGoSymbols } from "./extractGo.js";
import { extractJavaSymbols } from "./extractJava.js";
import { extractKotlinSymbols } from "./extractKotlin.js";
import { extractLuauSymbols } from "./extractLuau.js";
import { extractMarkdownSymbols } from "./extractMarkdown.js";
import { extractPythonSymbols } from "./extractPython.js";
import { extractRustSymbols } from "./extractRust.js";
import { extractTsJsSymbols } from "./extractTsJs.js";
import { OutlineBuilder } from "./format.js";
import { extractOutlineImports } from "./imports.js";
import { detectOutlineLanguage, isTypeScriptDeclarationFile } from "./language.js";
import { stripSourceForOutline, type StrippedSource } from "./stripper.js";

export function extractOutlineSymbols(
  content: string,
  language: OutlineLanguage,
): readonly OutlineSymbol[] {
  return extractFileOutline(content, language).symbols;
}

function extractFileOutline(content: string, language: OutlineLanguage, includeImports = false) {
  if (language === "markdown") {
    return { symbols: extractMarkdownSymbols(content), imports: undefined };
  }
  const source = stripSourceForOutline(content, language);
  return {
    symbols: extractCodeSymbols(source, language),
    imports: includeImports ? extractOutlineImports(source, language) : undefined,
  };
}

function extractCodeSymbols(
  stripped: StrippedSource,
  language: Exclude<OutlineLanguage, "markdown">,
): readonly OutlineSymbol[] {
  switch (language) {
    case "typescript":
    case "javascript":
      return extractTsJsSymbols(stripped);
    case "python":
      return extractPythonSymbols(stripped);
    case "rust":
      return extractRustSymbols(stripped);
    case "luau":
      return extractLuauSymbols(stripped);
    case "go":
      return extractGoSymbols(stripped);
    case "c":
    case "cpp":
      return extractCppSymbols(stripped);
    case "kotlin":
      return extractKotlinSymbols(stripped);
    case "java":
      return extractJavaSymbols(stripped);
    case "csharp":
      return extractCSharpSymbols(stripped);
  }
}

export async function executeOutlineTool(
  fence: WorkspaceFence,
  input: OutlineToolInput = {},
): Promise<OutlineToolOutput> {
  const maxFiles = clampInteger(
    input.maxFiles,
    DEFAULT_OUTLINE_MAX_FILES,
    MIN_OUTLINE_FILES,
    MAX_OUTLINE_FILES,
  );
  const globMatcher: GlobMatcher | null =
    input.glob !== undefined ? compileGlobMatcher(input.glob) : null;

  const resolvedStart = await fence.resolveAllowedPath(input.subpath);
  const builder = new OutlineBuilder();
  let skippedFiles = ZERO;
  let stopWalking = false;
  const visitedDirs = new Set<string>();

  async function inspectFile(
    canonicalPath: string,
    relativePath: string,
    isExplicitSingleFile: boolean,
  ): Promise<void> {
    if (stopWalking) {
      return;
    }
    if (globMatcher !== null && !globMatcher.matches(relativePath)) {
      return;
    }
    if (!isExplicitSingleFile && isTypeScriptDeclarationFile(relativePath)) {
      skippedFiles += ONE;
      return;
    }
    const language = detectOutlineLanguage(relativePath);
    if (language === null) {
      skippedFiles += ONE;
      return;
    }
    if (hasBinaryExtension(relativePath) || hasBinaryExtension(canonicalPath)) {
      skippedFiles += ONE;
      return;
    }

    const stats = await fs.stat(canonicalPath);
    if (!stats.isFile() || stats.size > MAX_SCANNABLE_FILE_BYTES) {
      skippedFiles += ONE;
      return;
    }

    try {
      await assertTextFile(canonicalPath, relativePath);
    } catch {
      skippedFiles += ONE;
      return;
    }

    if (builder.fileCount >= maxFiles) {
      stopWalking = true;
      return;
    }

    const content = await fs.readFile(canonicalPath, UTF8_ENCODING);
    const { symbols, imports } = extractFileOutline(content, language, input.includeImports);
    stopWalking = !builder.append(relativePath, language, symbols, imports);
  }

  async function walk(canonicalDirPath: string, relativeDirPath: string): Promise<void> {
    if (stopWalking || visitedDirs.has(canonicalDirPath)) {
      return;
    }
    visitedDirs.add(canonicalDirPath);

    const entries = await fence.listAllowedDirectoryEntries(canonicalDirPath, relativeDirPath);
    for (const entry of entries) {
      if (stopWalking) {
        return;
      }
      if (entry.isDirectory) {
        await walk(entry.canonicalPath, entry.relativePath);
      } else if (entry.isFile) {
        await inspectFile(entry.canonicalPath, entry.relativePath, false);
      }
    }
  }

  if (resolvedStart.isFile) {
    await inspectFile(resolvedStart.canonicalPath, resolvedStart.relativePath, true);
  } else if (resolvedStart.isDirectory) {
    await walk(resolvedStart.canonicalPath, resolvedStart.relativePath);
  }

  return builder.finish(skippedFiles, stopWalking);
}
