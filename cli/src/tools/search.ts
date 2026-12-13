import fs from "node:fs/promises";
import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  DEFAULT_SEARCH_CONTEXT_LINES,
  DEFAULT_SEARCH_MAX_HITS,
  MAX_SCANNABLE_FILE_BYTES,
  MAX_SEARCH_CONTEXT_LINES,
  MAX_SEARCH_HITS,
  type SearchContextLine,
  type SearchHit,
  type SearchMode,
  type SearchToolInput,
  type SearchToolOutput,
} from "@dirpeek/shared";
import {
  MIN_SEARCH_CONTEXT_LINES,
  MIN_SEARCH_HITS,
  ONE,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { ToolExecutionError } from "../errors.js";
import { assertTextFile, hasBinaryExtension } from "../security/binaryGuard.js";
import { type WorkspaceFence } from "../security/workspaceFence.js";
import { splitTextLines } from "./lineSplitter.js";

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined) {
    return fallback;
  }
  const floored = Math.floor(value);
  return Math.min(max, Math.max(min, floored));
}

function buildLineMatcher(pattern: string, mode: SearchMode): (line: string) => boolean {
  if (mode === "literal") {
    return (line: string) => line.includes(pattern);
  }
  let compiled: RegExp;
  try {
    compiled = new RegExp(pattern);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolExecutionError(`Invalid regex pattern: ${message}`);
  }
  return (line: string) => {
    compiled.lastIndex = ZERO;
    return compiled.test(line);
  };
}

function measureOutputBytes(
  hits: readonly SearchHit[],
  scannedFiles: number,
  truncated: boolean,
): number {
  const payload: SearchToolOutput = {
    hits,
    hitCount: hits.length,
    scannedFiles,
    truncated,
    byteLength: ZERO,
  };
  return Buffer.byteLength(JSON.stringify(payload), UTF8_ENCODING);
}

export async function executeSearchTool(
  fence: WorkspaceFence,
  input: SearchToolInput,
): Promise<SearchToolOutput> {
  if (input.pattern === "") {
    throw new ToolExecutionError("Search pattern must not be empty");
  }

  const mode: SearchMode = input.mode ?? "literal";
  const contextLines = clampInteger(
    input.contextLines,
    DEFAULT_SEARCH_CONTEXT_LINES,
    MIN_SEARCH_CONTEXT_LINES,
    MAX_SEARCH_CONTEXT_LINES,
  );
  const maxHits = clampInteger(
    input.maxHits,
    DEFAULT_SEARCH_MAX_HITS,
    MIN_SEARCH_HITS,
    MAX_SEARCH_HITS,
  );
  const matchesLine = buildLineMatcher(input.pattern, mode);

  const resolvedStart = await fence.resolveAllowedPath(input.subpath);
  const hits: SearchHit[] = [];
  let scannedFiles = ZERO;
  let truncated = false;
  const visitedDirs = new Set<string>();

  async function scanFile(canonicalPath: string, relativePath: string): Promise<void> {
    if (truncated) {
      return;
    }
    if (hasBinaryExtension(relativePath) || hasBinaryExtension(canonicalPath)) {
      return;
    }
    const stats = await fs.stat(canonicalPath);
    if (!stats.isFile() || stats.size > MAX_SCANNABLE_FILE_BYTES) {
      return;
    }
    try {
      await assertTextFile(canonicalPath, relativePath);
    } catch {
      return;
    }

    const content = await fs.readFile(canonicalPath, UTF8_ENCODING);
    scannedFiles += ONE;
    const lines = splitTextLines(content);

    for (let index = ZERO; index < lines.length; index += ONE) {
      const lineText = lines[index];
      if (lineText === undefined || !matchesLine(lineText)) {
        continue;
      }
      if (hits.length >= maxHits) {
        truncated = true;
        return;
      }

      const beforeStart = Math.max(ZERO, index - contextLines);
      const before: SearchContextLine[] = [];
      for (let b = beforeStart; b < index; b += ONE) {
        const ctxText = lines[b];
        if (ctxText !== undefined) {
          before.push({ lineNumber: b + ONE, text: ctxText });
        }
      }

      const afterEnd = Math.min(lines.length - ONE, index + contextLines);
      const after: SearchContextLine[] = [];
      for (let a = index + ONE; a <= afterEnd; a += ONE) {
        const ctxText = lines[a];
        if (ctxText !== undefined) {
          after.push({ lineNumber: a + ONE, text: ctxText });
        }
      }

      const candidateHit: SearchHit = {
        path: relativePath,
        lineNumber: index + ONE,
        lineText,
        before,
        after,
      };
      hits.push(candidateHit);
      if (measureOutputBytes(hits, scannedFiles, true) > DEFAULT_RESPONSE_BYTE_BUDGET) {
        hits.pop();
        truncated = true;
        return;
      }
    }
  }

  async function walk(canonicalDirPath: string, relativeDirPath: string): Promise<void> {
    if (truncated || visitedDirs.has(canonicalDirPath)) {
      return;
    }
    visitedDirs.add(canonicalDirPath);

    const entries = await fence.listAllowedDirectoryEntries(canonicalDirPath, relativeDirPath);
    for (const entry of entries) {
      if (truncated) {
        return;
      }
      if (entry.isDirectory) {
        await walk(entry.canonicalPath, entry.relativePath);
      } else if (entry.isFile) {
        await scanFile(entry.canonicalPath, entry.relativePath);
      }
    }
  }

  if (resolvedStart.isFile) {
    await scanFile(resolvedStart.canonicalPath, resolvedStart.relativePath);
  } else if (resolvedStart.isDirectory) {
    await walk(resolvedStart.canonicalPath, resolvedStart.relativePath);
  }

  const byteLength = measureOutputBytes(hits, scannedFiles, truncated);
  return {
    hits,
    hitCount: hits.length,
    scannedFiles,
    truncated,
    byteLength,
  };
}
