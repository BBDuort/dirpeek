import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  LINE_TRUNCATION_MARKER,
  MAX_RESPONSE_BYTE_BUDGET,
  type GitCommitInfo,
  type GitDiffToolInput,
  type GitDiffToolOutput,
} from "@dirpeek/shared";
import {
  GIT_COMMIT_INFO_ARGS,
  GIT_PATH_SEPARATOR,
  MAX_COMMIT_SUBJECT_CHARS,
  MIN_GIT_DIFF_BYTES,
  NEWLINE_CHAR,
  NULL_CHAR,
  ONE,
  ROOT_RELATIVE_PATH,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { SecurityFenceError, ToolExecutionError } from "../errors.js";
import { hasBinaryExtension } from "../security/binaryGuard.js";
import { toPosixRelativePath } from "../security/pathGuard.js";
import { isSecretDeniedPath } from "../security/secretDenylist.js";
import type { WorkspaceFence } from "../security/workspaceFence.js";
import { buildGitDiffArgs, type GitDiffQuery } from "./gitDiffArgs.js";
import {
  collectFencedDiffStat,
  collectFencedNumstatEntries,
  collectFencedUntrackedFiles,
  resolveFencedGitPath,
  truncateTextAtLineBoundary,
} from "./gitFence.js";
import {
  isBinaryDiffSection,
  parseCanonicalDiffHeaderPair,
  splitDiffSections,
  verifySectionMetadataMatchesPair,
  type CanonicalPathPair,
} from "./gitPatch.js";
import {
  isInsideGitWorkTree,
  resolveGitCommitRef,
  runGitCommand,
  validateGitDiffRefs,
} from "./gitRunner.js";
import { collectFencedUntrackedDiffs } from "./gitUntracked.js";
import { clipLineByCharLimit } from "./textPreview.js";

function clampMaxBytes(maxBytes: number | undefined): number {
  if (maxBytes === undefined) {
    return DEFAULT_RESPONSE_BYTE_BUDGET;
  }
  const floored = Math.floor(maxBytes);
  return Math.min(MAX_RESPONSE_BYTE_BUDGET, Math.max(MIN_GIT_DIFF_BYTES, floored));
}

async function readCommitInfo(cwd: string, hash: string): Promise<GitCommitInfo> {
  try {
    const output = await runGitCommand(cwd, [...GIT_COMMIT_INFO_ARGS, hash, GIT_PATH_SEPARATOR]);
    const [shortHash, date, subject] = output.split(NULL_CHAR);
    if (shortHash && date && subject !== undefined) {
      return {
        hash: shortHash,
        date,
        subject: clipLineByCharLimit(subject, MAX_COMMIT_SUBJECT_CHARS, LINE_TRUNCATION_MARKER).text,
      };
    }
  } catch {
    throw new ToolExecutionError("Could not read Git commit metadata");
  }
  throw new ToolExecutionError("Invalid Git commit metadata");
}

async function runUnifiedDiff(
  fence: WorkspaceFence,
  query: GitDiffQuery,
  maxBytes: number,
  extraSections: readonly string[] = [],
) {
  const gitArgs = buildGitDiffArgs(query, "patch");
  let rawDiff: string;
  let numstatEntries;
  try {
    [rawDiff, numstatEntries] = await Promise.all([
      runGitCommand(fence.canonicalRoot, gitArgs),
      collectFencedNumstatEntries(fence, query),
    ]);
  } catch (error) {
    if (error instanceof ToolExecutionError) {
      throw error;
    }
    throw new ToolExecutionError("git diff failed");
  }

  const allowedPairs: CanonicalPathPair[] = [];
  for (const entry of numstatEntries) {
    if (
      entry.allowed &&
      entry.allowedSrcPath !== null &&
      entry.allowedDstPath !== null
    ) {
      allowedPairs.push({
        src: entry.allowedSrcPath,
        dst: entry.allowedDstPath,
      });
    }
  }

  const sections = splitDiffSections(rawDiff);
  const allowedSections: string[] = [];
  let excludedFiles = ZERO;

  for (const section of sections) {
    if (section.trim() === "") {
      continue;
    }
    if (isBinaryDiffSection(section)) {
      excludedFiles += ONE;
      continue;
    }
    const firstLine = section.split(NEWLINE_CHAR)[ZERO] ?? "";
    const matchedPair = parseCanonicalDiffHeaderPair(firstLine, allowedPairs);
    if (
      matchedPair === null ||
      !verifySectionMetadataMatchesPair(section, matchedPair)
    ) {
      excludedFiles += ONE;
      continue;
    }

    const srcAllowed = await resolveFencedGitPath(fence, matchedPair.src, {
      rejectBinaryExtension: true,
    });
    const dstAllowed =
      matchedPair.dst === matchedPair.src
        ? srcAllowed
        : await resolveFencedGitPath(fence, matchedPair.dst, {
            rejectBinaryExtension: true,
          });
    if (srcAllowed === null || dstAllowed === null) {
      excludedFiles += ONE;
      continue;
    }

    allowedSections.push(section);
  }

  const sectionsToJoin = [...allowedSections];
  if (extraSections.length > ZERO) {
    const lastIndex = sectionsToJoin.length - ONE;
    const lastSection = sectionsToJoin[lastIndex];
    if (lastSection !== undefined && lastSection.endsWith(NEWLINE_CHAR)) {
      sectionsToJoin[lastIndex] = lastSection.slice(ZERO, lastSection.length - ONE);
    }
    sectionsToJoin.push(...extraSections);
  }

  const combinedDiff = sectionsToJoin.join(NEWLINE_CHAR);
  const { text: boundedDiff, truncated } = truncateTextAtLineBoundary(
    combinedDiff,
    maxBytes,
  );
  return {
    diff: boundedDiff,
    truncated,
    excludedFiles,
  };
}

async function resolveValidatedGitDiffPath(
  fence: WorkspaceFence,
  requestedPath: string,
): Promise<string> {
  try {
    const resolved = await fence.resolveAllowedPath(requestedPath);
    if (
      !resolved.isDirectory &&
      (hasBinaryExtension(resolved.relativePath) ||
        hasBinaryExtension(resolved.canonicalPath))
    ) {
      throw new SecurityFenceError(
        "BINARY_FILE",
        `Binary files are excluded from git_diff: ${resolved.relativePath}`,
        resolved.relativePath,
      );
    }
    return resolved.relativePath === ""
      ? ROOT_RELATIVE_PATH
      : resolved.relativePath;
  } catch (error) {
    if (!(error instanceof SecurityFenceError) || error.code !== "NOT_FOUND") {
      throw error;
    }

    const fencedMissing = await resolveFencedGitPath(fence, requestedPath, {
      rejectBinaryExtension: true,
    });
    if (fencedMissing !== null) {
      return fencedMissing;
    }

    const normalized = toPosixRelativePath(requestedPath);
    if (isSecretDeniedPath(normalized)) {
      throw new SecurityFenceError(
        "SECRET_DENIED",
        `Access denied by secret denylist: ${normalized}`,
        normalized,
      );
    }
    if (hasBinaryExtension(normalized)) {
      throw new SecurityFenceError(
        "BINARY_FILE",
        `Binary files are excluded from git_diff: ${normalized}`,
        normalized,
      );
    }
    if (
      normalized.length > ZERO &&
      !(await fence.isPathAllowed(normalized, false))
    ) {
      throw new SecurityFenceError(
        "IGNORED_PATH",
        `Path is excluded by .gitignore: ${normalized}`,
        normalized,
      );
    }
    throw new SecurityFenceError(
      "SYMLINK_ESCAPE",
      `Requested path is outside workspace root: ${requestedPath}`,
      requestedPath,
    );
  }
}

export async function executeGitDiffTool(
  fence: WorkspaceFence,
  input: GitDiffToolInput = {},
): Promise<GitDiffToolOutput> {
  validateGitDiffRefs(input);
  const { staged = false, baseRef, commit, statOnly, includeUntracked } = input;
  const includeUntrackedEnabled = includeUntracked === true;
  const maxBytes = clampMaxBytes(input.maxBytes);
  const paths: string[] = [];
  for (const requestedPath of input.paths ?? []) {
    paths.push(await resolveValidatedGitDiffPath(fence, requestedPath));
  }

  const mode = {
    staged,
    ...(baseRef !== undefined ? { baseRef } : {}),
    ...(commit !== undefined ? { commit } : {}),
    ...(statOnly !== undefined ? { statOnly } : {}),
    ...(includeUntrackedEnabled ? { includeUntracked: true } : {}),
  };
  if (!(await isInsideGitWorkTree(fence.canonicalRoot))) {
    return {
      isGitRepository: false,
      ...mode,
      diff: "",
      truncated: false,
      byteLength: ZERO,
      excludedFiles: ZERO,
      message: "Workspace is not a Git repository.",
    };
  }

  const query: GitDiffQuery = {
    staged,
    paths,
    baseRef: baseRef === undefined
      ? undefined
      : await resolveGitCommitRef(fence.canonicalRoot, baseRef, "baseRef"),
    commitHash: commit === undefined
      ? undefined
      : await resolveGitCommitRef(fence.canonicalRoot, commit, "commit"),
  };
  const commitInfo = query.commitHash
    ? await readCommitInfo(fence.canonicalRoot, query.commitHash)
    : undefined;
  if (includeUntrackedEnabled) {
    const untracked = await collectFencedUntrackedDiffs(fence, paths, {
      includePatch: !statOnly,
    });
    const result = statOnly
      ? await collectFencedDiffStat(fence, {
          ...query,
          maxBytes,
          extraEntries: untracked.entries.map((entry) => ({
            path: entry.path,
            addedCount: entry.lineCount,
          })),
        })
      : await runUnifiedDiff(
          fence,
          query,
          maxBytes,
          untracked.entries.map((entry) => entry.patch ?? ""),
        );
    const diff = "diffStat" in result ? result.diffStat : result.diff;

    return {
      isGitRepository: true,
      ...mode,
      ...(commitInfo ? { commitInfo } : {}),
      diff,
      truncated: result.truncated || untracked.truncated,
      byteLength: Buffer.byteLength(diff, UTF8_ENCODING),
      excludedFiles: result.excludedFiles + untracked.excludedFiles,
      untrackedFiles: untracked.untrackedFiles,
    };
  }

  const result = statOnly
    ? await collectFencedDiffStat(fence, { ...query, maxBytes })
    : await runUnifiedDiff(fence, query, maxBytes);
  const diff = "diffStat" in result ? result.diffStat : result.diff;
  const untracked = !staged && baseRef === undefined && commit === undefined
    ? await collectFencedUntrackedFiles(fence, paths)
    : undefined;

  return {
    isGitRepository: true,
    ...mode,
    ...(commitInfo ? { commitInfo } : {}),
    diff,
    truncated: result.truncated || !!untracked?.truncated,
    byteLength: Buffer.byteLength(diff, UTF8_ENCODING),
    excludedFiles: result.excludedFiles + (untracked?.excludedFiles ?? ZERO),
    ...(untracked ? { untrackedFiles: untracked.untrackedFiles } : {}),
  };
}
