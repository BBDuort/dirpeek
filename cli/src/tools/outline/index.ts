import fs from "node:fs/promises";
import {
  DEFAULT_OUTLINE_MAX_FILES,
  DEFAULT_RESPONSE_BYTE_BUDGET,
  MAX_OUTLINE_FILES,
  MAX_OUTLINE_SYMBOLS_PER_FILE,
  MAX_SCANNABLE_FILE_BYTES,
  type OutlineFileResult,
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
import { extractGoSymbols } from "./extractGo.js";
import { extractLuauSymbols } from "./extractLuau.js";
import { extractPythonSymbols } from "./extractPython.js";
import { extractRustSymbols } from "./extractRust.js";
import { extractTsJsSymbols } from "./extractTsJs.js";
import { detectOutlineLanguage, isTypeScriptDeclarationFile } from "./language.js";
import { stripSourceForOutline } from "./stripper.js";

export function extractOutlineSymbols(
  content: string,
  language: OutlineLanguage,
): readonly OutlineSymbol[] {
  const stripped = stripSourceForOutline(content, language);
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
  }
}

function measureOutlineBytes(
  files: readonly OutlineFileResult[],
  skippedFiles: number,
  truncated: boolean,
  byteLengthPlaceholder: number,
): number {
  const payload: OutlineToolOutput = {
    files,
    fileCount: files.length,
    skippedFiles,
    truncated,
    byteLength: byteLengthPlaceholder,
  };
  return Buffer.byteLength(JSON.stringify(payload), UTF8_ENCODING);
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
  const files: OutlineFileResult[] = [];
  let skippedFiles = ZERO;
  let truncated = false;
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

    if (files.length >= maxFiles) {
      truncated = true;
      stopWalking = true;
      return;
    }

    const content = await fs.readFile(canonicalPath, UTF8_ENCODING);
    const extracted = extractOutlineSymbols(content, language);
    const symbolCapHit = extracted.length > MAX_OUTLINE_SYMBOLS_PER_FILE;
    const boundedSymbols = symbolCapHit
      ? extracted.slice(ZERO, MAX_OUTLINE_SYMBOLS_PER_FILE)
      : extracted;

    const candidate: OutlineFileResult = {
      path: relativePath,
      language,
      symbols: boundedSymbols,
      truncated: symbolCapHit,
    };

    files.push(candidate);
    if (
      measureOutlineBytes(
        files,
        skippedFiles,
        true,
        DEFAULT_RESPONSE_BYTE_BUDGET,
      ) <= DEFAULT_RESPONSE_BYTE_BUDGET
    ) {
      if (symbolCapHit) {
        truncated = true;
      }
      return;
    }

    files.pop();
    const fittedSymbols: OutlineSymbol[] = [];
    for (const symbol of boundedSymbols) {
      fittedSymbols.push(symbol);
      const partial: OutlineFileResult = {
        path: relativePath,
        language,
        symbols: fittedSymbols,
        truncated: true,
      };
      files.push(partial);
      if (
        measureOutlineBytes(
          files,
          skippedFiles,
          true,
          DEFAULT_RESPONSE_BYTE_BUDGET,
        ) > DEFAULT_RESPONSE_BYTE_BUDGET
      ) {
        files.pop();
        fittedSymbols.pop();
        break;
      }
      files.pop();
    }

    if (fittedSymbols.length > ZERO) {
      files.push({
        path: relativePath,
        language,
        symbols: fittedSymbols,
        truncated: true,
      });
    }

    truncated = true;
    stopWalking = true;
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

  const output: OutlineToolOutput = {
    files,
    fileCount: files.length,
    skippedFiles,
    truncated,
    byteLength: ZERO,
  };
  output.byteLength = Buffer.byteLength(JSON.stringify(output), UTF8_ENCODING);
  return output;
}
