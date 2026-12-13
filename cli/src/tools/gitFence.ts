import fs from "node:fs/promises";
import path from "node:path";
import { MAX_GIT_DIFF_UNTRACKED_FILES } from "@dirpeek/shared";
import { FILE_NOT_FOUND_CODE } from "../cli/constants.js";
import {
  DECIMAL_RADIX,
  GIT_FLAG_LITERAL_PATHSPECS,
  GIT_NUMSTAT_BINARY_MARKER,
  GIT_NUMSTAT_FIELD_COUNT,
  GIT_NUMSTAT_TAB,
  NEWLINE_CHAR,
  NULL_CHAR,
  ONE,
  PARENT_DIR_POSIX_PREFIX,
  PARENT_SEGMENT,
  POSIX_SEPARATOR,
  ROOT_RELATIVE_PATH,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { ToolExecutionError } from "../errors.js";
import { hasBinaryExtension } from "../security/binaryGuard.js";
import {
  isCanonicalPathInsideRoot,
  toPosixRelativePath,
} from "../security/pathGuard.js";
import { isSecretDeniedPath } from "../security/secretDenylist.js";
import { type WorkspaceFence } from "../security/workspaceFence.js";
import { runGitCommand } from "./gitRunner.js";

export type GitCommandRunner = (
  cwd: string,
  args: readonly string[],
) => Promise<string>;

export interface FencedGitPathOptions {
  readonly canonicalRepoTopLevel?: string;
  readonly subpathPrefix?: string;
  readonly rejectBinaryExtension?: boolean;
}

export interface FencedNumstatQueryOptions {
  readonly staged: boolean;
  readonly baseRef?: string;
  readonly paths: readonly string[];
  readonly runGit?: GitCommandRunner;
}

export interface FencedDiffStatOptions extends FencedNumstatQueryOptions {
  readonly maxBytes: number;
}

export interface FencedNumstatEntry {
  readonly isBinary: boolean;
  readonly isRename: boolean;
  readonly addedCount: number | null;
  readonly deletedCount: number | null;
  readonly allowed: boolean;
  readonly allowedSrcPath: string | null;
  readonly allowedDstPath: string | null;
}

export interface FencedDiffStatResult {
  readonly diffStat: string;
  readonly truncated: boolean;
  readonly excludedFiles: number;
}

export interface FencedUntrackedFilesResult {
  readonly untrackedFiles: readonly string[];
  readonly excludedFiles: number;
  readonly truncated: boolean;
}

export function truncateTextAtLineBoundary(
  text: string,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  const totalBytes = Buffer.byteLength(text, UTF8_ENCODING);
  if (totalBytes <= maxBytes) {
    return { text, truncated: false };
  }

  const lines = text.split(NEWLINE_CHAR);
  const kept: string[] = [];
  let usedBytes = ZERO;

  for (const line of lines) {
    const piece = kept.length === ZERO ? line : `${NEWLINE_CHAR}${line}`;
    const pieceBytes = Buffer.byteLength(piece, UTF8_ENCODING);
    if (usedBytes + pieceBytes > maxBytes) {
      break;
    }
    kept.push(line);
    usedBytes += pieceBytes;
  }

  return {
    text: kept.join(NEWLINE_CHAR),
    truncated: true,
  };
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > ZERO && value[end - ONE] === POSIX_SEPARATOR) {
    end -= ONE;
  }
  return value.slice(ZERO, end);
}

async function isNearestExistingAncestorInsideRoot(
  canonicalRoot: string,
  candidatePath: string,
): Promise<boolean> {
  let current = path.dirname(candidatePath);
  while (true) {
    if (!isCanonicalPathInsideRoot(canonicalRoot, current)) {
      return false;
    }
    try {
      const canonicalAncestor = await fs.realpath(current);
      return isCanonicalPathInsideRoot(canonicalRoot, canonicalAncestor);
    } catch (error) {
      const nodeError = error as NodeJS.ErrnoException;
      if (nodeError.code !== FILE_NOT_FOUND_CODE) {
        return false;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        return false;
      }
      current = parent;
    }
  }
}

export async function resolveFencedGitPath(
  fence: WorkspaceFence,
  rawPath: string,
  options: FencedGitPathOptions = {},
): Promise<string | null> {
  const cleaned = stripTrailingSlashes(rawPath);
  if (cleaned.length === ZERO || cleaned.includes(NULL_CHAR)) {
    return null;
  }

  let absoluteCandidate: string;
  let workspaceRel: string;

  if (options.canonicalRepoTopLevel !== undefined) {
    absoluteCandidate = path.resolve(options.canonicalRepoTopLevel, cleaned);
    if (!isCanonicalPathInsideRoot(fence.canonicalRoot, absoluteCandidate)) {
      return null;
    }
    workspaceRel = toPosixRelativePath(
      path.relative(fence.canonicalRoot, absoluteCandidate),
    );
  } else {
    if (path.isAbsolute(cleaned)) {
      return null;
    }
    const normalized = toPosixRelativePath(cleaned);
    if (
      normalized.length === ZERO ||
      normalized === PARENT_SEGMENT ||
      normalized.startsWith(PARENT_DIR_POSIX_PREFIX)
    ) {
      return null;
    }
    absoluteCandidate = path.resolve(fence.canonicalRoot, normalized);
    if (!isCanonicalPathInsideRoot(fence.canonicalRoot, absoluteCandidate)) {
      return null;
    }
    workspaceRel = normalized;
  }

  if (workspaceRel.length === ZERO) {
    return null;
  }

  if (
    options.subpathPrefix !== undefined &&
    options.subpathPrefix.length > ZERO &&
    workspaceRel !== options.subpathPrefix &&
    !workspaceRel.startsWith(`${options.subpathPrefix}${POSIX_SEPARATOR}`)
  ) {
    return null;
  }

  if (isSecretDeniedPath(workspaceRel)) {
    return null;
  }
  if (options.rejectBinaryExtension && hasBinaryExtension(workspaceRel)) {
    return null;
  }

  try {
    const canonicalEntry = await fs.realpath(absoluteCandidate);
    if (!isCanonicalPathInsideRoot(fence.canonicalRoot, canonicalEntry)) {
      return null;
    }
    const canonicalRel = toPosixRelativePath(
      path.relative(fence.canonicalRoot, canonicalEntry),
    );
    if (isSecretDeniedPath(canonicalRel)) {
      return null;
    }
    if (options.rejectBinaryExtension && hasBinaryExtension(canonicalRel)) {
      return null;
    }
    if (!(await fence.isPathAllowed(workspaceRel, false))) {
      return null;
    }
    if (
      canonicalRel !== workspaceRel &&
      !(await fence.isPathAllowed(canonicalRel, false))
    ) {
      return null;
    }
    return workspaceRel;
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code !== FILE_NOT_FOUND_CODE) {
      return null;
    }
    if (
      !(await isNearestExistingAncestorInsideRoot(
        fence.canonicalRoot,
        absoluteCandidate,
      ))
    ) {
      return null;
    }
    if (!(await fence.isPathAllowed(workspaceRel, false))) {
      return null;
    }
    return workspaceRel;
  }
}

export async function collectFencedNumstatEntries(
  fence: WorkspaceFence,
  options: FencedNumstatQueryOptions,
): Promise<readonly FencedNumstatEntry[]> {
  const gitArgs: string[] = [
    GIT_FLAG_LITERAL_PATHSPECS,
    "diff",
    "--numstat",
    "-z",
    "--relative",
    "--no-ext-diff",
    "--no-textconv",
  ];
  if (options.staged) {
    gitArgs.push("--cached");
  } else if (options.baseRef !== undefined) {
    gitArgs.push(options.baseRef);
  }
  gitArgs.push("--");
  if (options.paths.length > ZERO) {
    gitArgs.push(...options.paths);
  } else {
    gitArgs.push(ROOT_RELATIVE_PATH);
  }

  const executeGit = options.runGit ?? runGitCommand;
  let rawNumstat: string;
  try {
    rawNumstat = await executeGit(fence.canonicalRoot, gitArgs);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolExecutionError(`git diff --numstat failed: ${message}`);
  }

  if (rawNumstat.length === ZERO) {
    return [];
  }

  const tokens = rawNumstat.split(NULL_CHAR);
  const entries: FencedNumstatEntry[] = [];

  let index = ZERO;
  while (index < tokens.length) {
    const token = tokens[index];
    index += ONE;
    if (token === undefined || token.length === ZERO) {
      continue;
    }

    const parts = token.split(GIT_NUMSTAT_TAB);
    if (parts.length < GIT_NUMSTAT_FIELD_COUNT) {
      continue;
    }
    const [addedRaw, deletedRaw, ...restPathParts] = parts;
    const pathField = restPathParts.join(GIT_NUMSTAT_TAB);
    const isRename = pathField.length === ZERO;

    let rawSrcPath: string;
    let rawDstPath: string;
    if (isRename) {
      const oldPath = tokens[index];
      const newPath = tokens[index + ONE];
      index += ONE + ONE;
      if (
        oldPath === undefined ||
        newPath === undefined ||
        oldPath.length === ZERO ||
        newPath.length === ZERO
      ) {
        entries.push({
          isBinary: false,
          isRename: true,
          addedCount: null,
          deletedCount: null,
          allowed: false,
          allowedSrcPath: null,
          allowedDstPath: null,
        });
        continue;
      }
      rawSrcPath = oldPath;
      rawDstPath = newPath;
    } else {
      rawSrcPath = pathField;
      rawDstPath = pathField;
    }

    const isBinary =
      addedRaw === GIT_NUMSTAT_BINARY_MARKER ||
      deletedRaw === GIT_NUMSTAT_BINARY_MARKER;
    if (isBinary) {
      entries.push({
        isBinary: true,
        isRename,
        addedCount: null,
        deletedCount: null,
        allowed: false,
        allowedSrcPath: null,
        allowedDstPath: null,
      });
      continue;
    }

    const addedCount = Number.parseInt(addedRaw ?? "", DECIMAL_RADIX);
    const deletedCount = Number.parseInt(deletedRaw ?? "", DECIMAL_RADIX);
    if (Number.isNaN(addedCount) || Number.isNaN(deletedCount)) {
      entries.push({
        isBinary: false,
        isRename,
        addedCount: null,
        deletedCount: null,
        allowed: false,
        allowedSrcPath: null,
        allowedDstPath: null,
      });
      continue;
    }

    const allowedSrcPath = await resolveFencedGitPath(fence, rawSrcPath, {
      rejectBinaryExtension: true,
    });
    const allowedDstPath =
      rawDstPath === rawSrcPath
        ? allowedSrcPath
        : await resolveFencedGitPath(fence, rawDstPath, {
            rejectBinaryExtension: true,
          });

    const allowed = allowedSrcPath !== null && allowedDstPath !== null;
    entries.push({
      isBinary: false,
      isRename,
      addedCount,
      deletedCount,
      allowed,
      allowedSrcPath,
      allowedDstPath,
    });
  }

  return entries;
}

function formatDiffStatSummaryLine(
  fileCount: number,
  insertions: number,
  deletions: number,
): string {
  const fileLabel = fileCount === ONE ? "file" : "files";
  const insertionLabel = insertions === ONE ? "insertion" : "insertions";
  const deletionLabel = deletions === ONE ? "deletion" : "deletions";
  return `${fileCount} ${fileLabel} changed, ${insertions} ${insertionLabel}(+), ${deletions} ${deletionLabel}(-)`;
}

export async function collectFencedDiffStat(
  fence: WorkspaceFence,
  options: FencedDiffStatOptions,
): Promise<FencedDiffStatResult> {
  const entries = await collectFencedNumstatEntries(fence, {
    staged: options.staged,
    ...(options.baseRef !== undefined ? { baseRef: options.baseRef } : {}),
    paths: options.paths,
    ...(options.runGit !== undefined ? { runGit: options.runGit } : {}),
  });

  if (entries.length === ZERO) {
    return {
      diffStat: "",
      truncated: false,
      excludedFiles: ZERO,
    };
  }

  const statLines: string[] = [];
  let totalInsertions = ZERO;
  let totalDeletions = ZERO;
  let excludedFiles = ZERO;

  for (const entry of entries) {
    if (
      !entry.allowed ||
      entry.allowedSrcPath === null ||
      entry.allowedDstPath === null ||
      entry.addedCount === null ||
      entry.deletedCount === null
    ) {
      excludedFiles += ONE;
      continue;
    }

    const displayPath = entry.isRename
      ? `${entry.allowedSrcPath} => ${entry.allowedDstPath}`
      : entry.allowedSrcPath;

    statLines.push(
      `${displayPath} | +${entry.addedCount} -${entry.deletedCount}`,
    );
    totalInsertions += entry.addedCount;
    totalDeletions += entry.deletedCount;
  }

  if (statLines.length === ZERO) {
    return {
      diffStat: "",
      truncated: false,
      excludedFiles,
    };
  }

  statLines.push(
    formatDiffStatSummaryLine(statLines.length, totalInsertions, totalDeletions),
  );
  const combined = statLines.join(NEWLINE_CHAR);
  const { text, truncated } = truncateTextAtLineBoundary(
    combined,
    options.maxBytes,
  );

  return {
    diffStat: text,
    truncated,
    excludedFiles,
  };
}

export async function collectFencedUntrackedFiles(
  fence: WorkspaceFence,
  paths: readonly string[],
): Promise<FencedUntrackedFilesResult> {
  const gitArgs: string[] = [
    GIT_FLAG_LITERAL_PATHSPECS,
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
  ];
  if (paths.length > ZERO) {
    gitArgs.push(...paths);
  } else {
    gitArgs.push(ROOT_RELATIVE_PATH);
  }

  let rawOutput: string;
  try {
    rawOutput = await runGitCommand(fence.canonicalRoot, gitArgs);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolExecutionError(`git ls-files failed: ${message}`);
  }

  if (rawOutput.length === ZERO) {
    return {
      untrackedFiles: [],
      excludedFiles: ZERO,
      truncated: false,
    };
  }

  const tokens = rawOutput.split(NULL_CHAR);
  const untrackedFiles: string[] = [];
  let excludedFiles = ZERO;
  let truncated = false;

  for (const token of tokens) {
    if (token.length === ZERO) {
      continue;
    }
    const allowedPath = await resolveFencedGitPath(fence, token, {
      rejectBinaryExtension: true,
    });
    if (allowedPath === null) {
      excludedFiles += ONE;
      continue;
    }
    if (untrackedFiles.length >= MAX_GIT_DIFF_UNTRACKED_FILES) {
      truncated = true;
      continue;
    }
    untrackedFiles.push(allowedPath);
  }

  return {
    untrackedFiles,
    excludedFiles,
    truncated,
  };
}
