import fs from "node:fs/promises";
import {
  CARRIAGE_RETURN_CHAR,
  DIFF_GIT_HEADER_PREFIX,
  GIT_DIFF_ADDED_LINE_PREFIX,
  GIT_DIFF_DEV_NULL_PATH,
  GIT_DIFF_DST_PREFIX,
  GIT_DIFF_HUNK_SUFFIX,
  GIT_DIFF_NEW_FILE_HUNK_PREFIX,
  GIT_DIFF_NEW_FILE_MODE_LINE,
  GIT_DIFF_NEW_FILE_PREFIX,
  GIT_DIFF_NO_NEWLINE_LINE,
  GIT_DIFF_OLD_FILE_PREFIX,
  GIT_DIFF_SPACE_SEPARATOR,
  GIT_DIFF_SRC_PREFIX,
  NEWLINE_CHAR,
  ONE,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { SecurityFenceError } from "../errors.js";
import type { WorkspaceFence } from "../security/workspaceFence.js";
import { collectFencedUntrackedFiles } from "./gitFence.js";
import { splitTextLines } from "./lineSplitter.js";

export interface FencedUntrackedEntry {
  readonly path: string;
  readonly lineCount: number;
  readonly patch?: string;
}

export interface FencedUntrackedDiffResult {
  readonly entries: readonly FencedUntrackedEntry[];
  readonly untrackedFiles: readonly string[];
  readonly excludedFiles: number;
  readonly truncated: boolean;
}

function parseUntrackedContent(content: string): {
  readonly lines: readonly string[];
  readonly hasTrailingNewline: boolean;
} {
  if (content.length === ZERO) {
    return { lines: [], hasTrailingNewline: true };
  }
  const normalized = content.replaceAll(
    `${CARRIAGE_RETURN_CHAR}${NEWLINE_CHAR}`,
    NEWLINE_CHAR,
  );
  return {
    lines: splitTextLines(normalized),
    hasTrailingNewline: normalized.endsWith(NEWLINE_CHAR),
  };
}

export function formatSyntheticNewFilePatch(
  filePath: string,
  content: string,
): { readonly lineCount: number; readonly patch: string } {
  const { lines, hasTrailingNewline } = parseUntrackedContent(content);
  const patchLines: string[] = [
    `${DIFF_GIT_HEADER_PREFIX}${GIT_DIFF_SRC_PREFIX}${filePath}${GIT_DIFF_SPACE_SEPARATOR}${GIT_DIFF_DST_PREFIX}${filePath}`,
    GIT_DIFF_NEW_FILE_MODE_LINE,
  ];

  if (lines.length > ZERO) {
    patchLines.push(
      `${GIT_DIFF_OLD_FILE_PREFIX}${GIT_DIFF_DEV_NULL_PATH}`,
      `${GIT_DIFF_NEW_FILE_PREFIX}${GIT_DIFF_DST_PREFIX}${filePath}`,
      `${GIT_DIFF_NEW_FILE_HUNK_PREFIX}${lines.length}${GIT_DIFF_HUNK_SUFFIX}`,
    );
    for (const line of lines) {
      patchLines.push(`${GIT_DIFF_ADDED_LINE_PREFIX}${line}`);
    }
    if (!hasTrailingNewline) {
      patchLines.push(GIT_DIFF_NO_NEWLINE_LINE);
    }
  }

  return {
    lineCount: lines.length,
    patch: patchLines.join(NEWLINE_CHAR),
  };
}

export async function collectFencedUntrackedDiffs(
  fence: WorkspaceFence,
  paths: readonly string[],
  options: { readonly includePatch?: boolean } = {},
): Promise<FencedUntrackedDiffResult> {
  const listed = await collectFencedUntrackedFiles(fence, paths);
  const includePatch = options.includePatch ?? true;
  const entries: FencedUntrackedEntry[] = [];
  let excludedFiles = listed.excludedFiles;

  for (const candidatePath of listed.untrackedFiles) {
    try {
      const resolved = await fence.assertReadableTextFile(candidatePath);
      const content = await fs.readFile(resolved.canonicalPath, UTF8_ENCODING);
      if (includePatch) {
        const { lineCount, patch } = formatSyntheticNewFilePatch(
          candidatePath,
          content,
        );
        entries.push({ path: candidatePath, lineCount, patch });
      } else {
        const { lines } = parseUntrackedContent(content);
        entries.push({ path: candidatePath, lineCount: lines.length });
      }
    } catch (error) {
      if (error instanceof SecurityFenceError) {
        excludedFiles += ONE;
        continue;
      }
      throw error;
    }
  }

  return {
    entries,
    untrackedFiles: entries.map((entry) => entry.path),
    excludedFiles,
    truncated: listed.truncated,
  };
}
