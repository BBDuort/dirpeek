import fs from "node:fs/promises";
import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  DEFAULT_SEARCH_CONTEXT_LINES,
  DEFAULT_SEARCH_MAX_HITS,
  LINE_TRUNCATION_MARKER,
  MAX_SCANNABLE_FILE_BYTES,
  MAX_SEARCH_CONTEXT_LINES,
  MAX_SEARCH_HITS,
  MAX_SEARCH_LINE_CHARS,
  MAX_SEARCH_PATTERN_LENGTH,
  type SearchFileMatches,
  type SearchFileSummary,
  type SearchHunk,
  type SearchMode,
  type SearchToolInput,
  type SearchToolOutput,
} from "@dirpeek/shared";
import {
  FIRST_LINE_NUMBER,
  MIN_SEARCH_CONTEXT_LINES,
  MIN_SEARCH_HITS,
  NEWLINE_CHAR,
  ONE,
  SEARCH_REGEX_TIMEOUT_MS,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { InvalidParamsError, ToolExecutionError } from "../errors.js";
import { assertTextFile, hasBinaryExtension } from "../security/binaryGuard.js";
import { type WorkspaceFence } from "../security/workspaceFence.js";
import { clampInteger } from "./bounds.js";
import { compileGlobMatcher, type GlobMatcher } from "./glob.js";
import { splitTextLines } from "./lineSplitter.js";
import {
  createBoundedRegexMatcher,
  type BoundedRegexMatcher,
} from "./regexWorker.js";
import { clipLineByCharLimit } from "./textPreview.js";

export interface SearchToolExecutionOptions {
  readonly regexTimeoutMs?: number;
}

interface RawSearchSpan {
  readonly startIndex: number;
  endIndex: number;
  readonly matchIndices: number[];
}

function findLiteralMatchingLineIndices(
  lines: readonly string[],
  pattern: string,
  ignoreCase: boolean,
): readonly number[] {
  const indices: number[] = [];
  for (let index = ZERO; index < lines.length; index += ONE) {
    const lineText = lines[index];
    if (lineText === undefined) {
      continue;
    }
    const haystack = ignoreCase ? lineText.toLowerCase() : lineText;
    if (haystack.includes(pattern)) {
      indices.push(index);
    }
  }
  return indices;
}

function groupMatchSpans(
  totalLines: number,
  matchIndices: readonly number[],
  contextLines: number,
): RawSearchSpan[] {
  const spans: RawSearchSpan[] = [];
  const lastLineIndex = totalLines - ONE;

  for (const matchIndex of matchIndices) {
    const spanStart = Math.max(ZERO, matchIndex - contextLines);
    const spanEnd = Math.min(lastLineIndex, matchIndex + contextLines);
    const previous = spans[spans.length - ONE];
    if (previous !== undefined && spanStart <= previous.endIndex + ONE) {
      previous.endIndex = Math.max(previous.endIndex, spanEnd);
      previous.matchIndices.push(matchIndex);
    } else {
      spans.push({
        startIndex: spanStart,
        endIndex: spanEnd,
        matchIndices: [matchIndex],
      });
    }
  }

  return spans;
}

function formatSearchSpan(
  lines: readonly string[],
  span: RawSearchSpan,
  literalPattern: string | undefined,
  ignoreCase: boolean,
): SearchHunk {
  const matchSet = new Set<number>(span.matchIndices);
  const formattedLines: string[] = [];
  let lineTruncated = false;

  for (let lineIdx = span.startIndex; lineIdx <= span.endIndex; lineIdx += ONE) {
    const rawLine = lines[lineIdx] ?? "";
    let focusOffset: number | undefined;
    if (matchSet.has(lineIdx) && literalPattern !== undefined) {
      const haystack = ignoreCase ? rawLine.toLowerCase() : rawLine;
      const found = haystack.indexOf(literalPattern);
      if (found >= ZERO) {
        focusOffset = found;
      }
    }
    const preview = clipLineByCharLimit(
      rawLine,
      MAX_SEARCH_LINE_CHARS,
      LINE_TRUNCATION_MARKER,
      focusOffset,
    );
    if (preview.truncated) {
      lineTruncated = true;
    }
    formattedLines.push(preview.text);
  }

  return {
    startLine: span.startIndex + FIRST_LINE_NUMBER,
    endLine: span.endIndex + FIRST_LINE_NUMBER,
    matchLines: span.matchIndices.map((idx) => idx + FIRST_LINE_NUMBER),
    content: formattedLines.join(NEWLINE_CHAR),
    ...(lineTruncated ? { lineTruncated: true } : {}),
  };
}

function measureMatchesOutputBytes(
  matches: readonly SearchFileMatches[],
  hitCount: number,
  scannedFiles: number,
  truncated: boolean,
  byteLengthPlaceholder: number,
): number {
  const payload: SearchToolOutput = {
    matches,
    hitCount,
    scannedFiles,
    truncated,
    byteLength: byteLengthPlaceholder,
  };
  return Buffer.byteLength(JSON.stringify(payload), UTF8_ENCODING);
}

function measureFilesOnlyOutputBytes(
  files: readonly SearchFileSummary[],
  hitCount: number,
  scannedFiles: number,
  truncated: boolean,
  byteLengthPlaceholder: number,
): number {
  const payload: SearchToolOutput = {
    matches: [],
    files,
    hitCount,
    scannedFiles,
    truncated,
    byteLength: byteLengthPlaceholder,
  };
  return Buffer.byteLength(JSON.stringify(payload), UTF8_ENCODING);
}

export async function executeSearchTool(
  fence: WorkspaceFence,
  input: SearchToolInput,
  options: SearchToolExecutionOptions = {},
): Promise<SearchToolOutput> {
  if (input.pattern === "") {
    throw new ToolExecutionError("Search pattern must not be empty");
  }
  if (input.pattern.length > MAX_SEARCH_PATTERN_LENGTH) {
    throw new InvalidParamsError(
      `Search pattern exceeds maximum length of ${MAX_SEARCH_PATTERN_LENGTH} characters`,
    );
  }

  const mode: SearchMode = input.mode ?? "literal";
  const ignoreCase = input.ignoreCase ?? false;
  const filesOnly = input.filesOnly ?? false;
  const globMatcher: GlobMatcher | null =
    input.glob !== undefined ? compileGlobMatcher(input.glob) : null;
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
  const regexTimeoutMs = options.regexTimeoutMs ?? SEARCH_REGEX_TIMEOUT_MS;
  const regexMatcher: BoundedRegexMatcher | null =
    mode === "regex"
      ? createBoundedRegexMatcher(input.pattern, regexTimeoutMs, ignoreCase)
      : null;
  const literalPattern =
    mode === "literal"
      ? ignoreCase
        ? input.pattern.toLowerCase()
        : input.pattern
      : undefined;

  try {
    const resolvedStart = await fence.resolveAllowedPath(input.subpath);
    const matches: SearchFileMatches[] = [];
    const files: SearchFileSummary[] = [];
    let totalHitCount = ZERO;
    let filesOnlyHitCount = ZERO;
    let scannedFiles = ZERO;
    let truncated = false;
    const visitedDirs = new Set<string>();

    async function scanFile(
      canonicalPath: string,
      relativePath: string,
    ): Promise<void> {
      if (truncated) {
        return;
      }
      if (globMatcher !== null && !globMatcher.matches(relativePath)) {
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
      const matchingIndices =
        regexMatcher !== null
          ? await regexMatcher.matchLines(lines)
          : findLiteralMatchingLineIndices(
              lines,
              literalPattern ?? input.pattern,
              ignoreCase,
            );

      if (matchingIndices.length === ZERO) {
        return;
      }

      if (filesOnly) {
        const firstIndex = matchingIndices[ZERO];
        if (firstIndex === undefined) {
          return;
        }
        if (files.length >= maxHits) {
          truncated = true;
          return;
        }
        const matchCount = matchingIndices.length;
        const summary: SearchFileSummary = {
          path: relativePath,
          matchCount,
          firstLineNumber: firstIndex + FIRST_LINE_NUMBER,
        };
        files.push(summary);
        filesOnlyHitCount += matchCount;
        if (
          measureFilesOnlyOutputBytes(
            files,
            filesOnlyHitCount,
            scannedFiles,
            true,
            DEFAULT_RESPONSE_BYTE_BUDGET,
          ) > DEFAULT_RESPONSE_BYTE_BUDGET
        ) {
          files.pop();
          filesOnlyHitCount -= matchCount;
          truncated = true;
        }
        return;
      }

      const remainingHitCap = maxHits - totalHitCount;
      if (remainingHitCap <= ZERO) {
        truncated = true;
        return;
      }

      const hitCapTriggered = matchingIndices.length > remainingHitCap;
      const acceptedIndices = hitCapTriggered
        ? matchingIndices.slice(ZERO, remainingHitCap)
        : matchingIndices;

      const rawSpans = groupMatchSpans(lines.length, acceptedIndices, contextLines);
      const fileHunks: SearchHunk[] = [];

      const fitsCandidate = (
        extraHunks: readonly SearchHunk[],
        extraHits: number,
      ): boolean => {
        const candidateMatches: readonly SearchFileMatches[] = [
          ...matches,
          { path: relativePath, hunks: [...fileHunks, ...extraHunks] },
        ];
        return (
          measureMatchesOutputBytes(
            candidateMatches,
            totalHitCount + extraHits,
            scannedFiles,
            true,
            DEFAULT_RESPONSE_BYTE_BUDGET,
          ) <= DEFAULT_RESPONSE_BYTE_BUDGET
        );
      };

      let budgetExhausted = false;
      for (const span of rawSpans) {
        const fullHunk = formatSearchSpan(lines, span, literalPattern, ignoreCase);
        if (fitsCandidate([fullHunk], span.matchIndices.length)) {
          fileHunks.push(fullHunk);
          totalHitCount += span.matchIndices.length;
          continue;
        }

        budgetExhausted = true;
        let fittedWithReducedContext = false;
        for (
          let reducedContext = contextLines - ONE;
          reducedContext >= ZERO;
          reducedContext -= ONE
        ) {
          const reducedSpans = groupMatchSpans(
            lines.length,
            span.matchIndices,
            reducedContext,
          );
          const reducedHunks = reducedSpans.map((reducedSpan) =>
            formatSearchSpan(lines, reducedSpan, literalPattern, ignoreCase),
          );
          if (fitsCandidate(reducedHunks, span.matchIndices.length)) {
            fileHunks.push(...reducedHunks);
            totalHitCount += span.matchIndices.length;
            fittedWithReducedContext = true;
            break;
          }
        }

        if (!fittedWithReducedContext) {
          const fittedMatchIndices: number[] = [];
          for (const matchIndex of span.matchIndices) {
            const nextIndices = [...fittedMatchIndices, matchIndex];
            const zeroCtxSpans = groupMatchSpans(lines.length, nextIndices, ZERO);
            const zeroCtxHunks = zeroCtxSpans.map((zeroSpan) =>
              formatSearchSpan(lines, zeroSpan, literalPattern, ignoreCase),
            );
            if (fitsCandidate(zeroCtxHunks, nextIndices.length)) {
              fittedMatchIndices.push(matchIndex);
            } else {
              break;
            }
          }
          if (fittedMatchIndices.length > ZERO) {
            const finalSpans = groupMatchSpans(
              lines.length,
              fittedMatchIndices,
              ZERO,
            );
            const finalHunks = finalSpans.map((finalSpan) =>
              formatSearchSpan(lines, finalSpan, literalPattern, ignoreCase),
            );
            fileHunks.push(...finalHunks);
            totalHitCount += fittedMatchIndices.length;
          }
        }
        break;
      }

      if (fileHunks.length > ZERO) {
        matches.push({ path: relativePath, hunks: fileHunks });
      }
      if (budgetExhausted || hitCapTriggered) {
        truncated = true;
      }
    }

    async function walk(
      canonicalDirPath: string,
      relativeDirPath: string,
    ): Promise<void> {
      if (truncated || visitedDirs.has(canonicalDirPath)) {
        return;
      }
      visitedDirs.add(canonicalDirPath);

      const entries = await fence.listAllowedDirectoryEntries(
        canonicalDirPath,
        relativeDirPath,
      );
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

    if (filesOnly) {
      const output: SearchToolOutput = {
        matches: [],
        files,
        hitCount: filesOnlyHitCount,
        scannedFiles,
        truncated,
        byteLength: ZERO,
      };
      output.byteLength = Buffer.byteLength(
        JSON.stringify(output),
        UTF8_ENCODING,
      );
      return output;
    }

    const output: SearchToolOutput = {
      matches,
      hitCount: totalHitCount,
      scannedFiles,
      truncated,
      byteLength: ZERO,
    };
    output.byteLength = Buffer.byteLength(
      JSON.stringify(output),
      UTF8_ENCODING,
    );
    return output;
  } finally {
    if (regexMatcher !== null) {
      await regexMatcher.close();
    }
  }
}
