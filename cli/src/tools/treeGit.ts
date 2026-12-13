import {
  MAX_TREE_GIT_DIFF_STAT_BYTES,
  MAX_TREE_GIT_RECENT_COMMITS,
  MAX_TREE_GIT_STATUS_ENTRIES,
  type TreeGitCommitSummary,
  type TreeGitInfo,
  type TreeGitStatusEntry,
} from "@dirpeek/shared";
import {
  GIT_FLAG_LITERAL_PATHSPECS,
  GIT_LOG_FIELD_SEPARATOR,
  GIT_LOG_FORMAT_ARG,
  GIT_STATUS_CODE_LENGTH,
  GIT_STATUS_COPY_CODE,
  GIT_STATUS_PREFIX_LENGTH,
  GIT_STATUS_RENAME_CODE,
  NULL_CHAR,
  ONE,
  ROOT_RELATIVE_PATH,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { type WorkspaceFence } from "../security/workspaceFence.js";
import {
  collectFencedDiffStat,
  resolveFencedGitPath,
  truncateTextAtLineBoundary,
  type GitCommandRunner,
} from "./gitFence.js";
import {
  isInsideGitWorkTree,
  resolveGitTopLevel,
  runGitCommand,
} from "./gitRunner.js";

export interface TreeGitExecutionOptions {
  readonly runGit?: GitCommandRunner;
}

function isRenameOrCopyStatus(statusCode: string): boolean {
  return (
    statusCode.includes(GIT_STATUS_RENAME_CODE) ||
    statusCode.includes(GIT_STATUS_COPY_CODE)
  );
}

async function readBranchName(
  cwd: string,
  executeGit: GitCommandRunner,
): Promise<string | null> {
  try {
    const output = await executeGit(cwd, [
      "symbolic-ref",
      "--quiet",
      "--short",
      "HEAD",
    ]);
    const trimmed = output.trim();
    return trimmed.length > ZERO ? trimmed : null;
  } catch {
    return null;
  }
}

async function readShortHead(
  cwd: string,
  executeGit: GitCommandRunner,
): Promise<string | null> {
  try {
    const output = await executeGit(cwd, ["rev-parse", "--short", "HEAD"]);
    const trimmed = output.trim();
    return trimmed.length > ZERO ? trimmed : null;
  } catch {
    return null;
  }
}

async function readRecentCommits(
  cwd: string,
  executeGit: GitCommandRunner,
): Promise<{
  readonly commits: readonly TreeGitCommitSummary[];
  readonly failed: boolean;
}> {
  try {
    const output = await executeGit(cwd, [
      "log",
      "-n",
      String(MAX_TREE_GIT_RECENT_COMMITS),
      GIT_LOG_FORMAT_ARG,
      "-z",
    ]);
    if (output.length === ZERO) {
      return { commits: [], failed: false };
    }
    const commits: TreeGitCommitSummary[] = [];
    const records = output.split(NULL_CHAR);
    for (const record of records) {
      if (record.length === ZERO) {
        continue;
      }
      const separatorIndex = record.indexOf(GIT_LOG_FIELD_SEPARATOR);
      if (separatorIndex === -ONE) {
        continue;
      }
      const hash = record.slice(ZERO, separatorIndex).trim();
      const subject = record.slice(separatorIndex + ONE).trim();
      if (hash.length > ZERO) {
        commits.push({ hash, subject });
      }
    }
    return { commits, failed: false };
  } catch {
    return { commits: [], failed: true };
  }
}

async function readFencedStatusEntries(
  fence: WorkspaceFence,
  canonicalRepoTopLevel: string,
  subpath: string,
  executeGit: GitCommandRunner,
): Promise<{
  readonly statusEntries: TreeGitStatusEntry[];
  readonly excludedStatusEntries: number;
  readonly truncated: boolean;
  readonly unavailable: boolean;
}> {
  const pathspec = subpath.length > ZERO ? subpath : ROOT_RELATIVE_PATH;
  let rawStatus: string;
  try {
    rawStatus = await executeGit(fence.canonicalRoot, [
      GIT_FLAG_LITERAL_PATHSPECS,
      "status",
      "--porcelain=v1",
      "-z",
      "-uall",
      "--",
      pathspec,
    ]);
  } catch {
    return {
      statusEntries: [],
      excludedStatusEntries: ZERO,
      truncated: true,
      unavailable: true,
    };
  }

  if (rawStatus.length === ZERO) {
    return {
      statusEntries: [],
      excludedStatusEntries: ZERO,
      truncated: false,
      unavailable: false,
    };
  }

  const tokens = rawStatus.split(NULL_CHAR);
  const statusEntries: TreeGitStatusEntry[] = [];
  let excludedStatusEntries = ZERO;
  let truncated = false;

  let index = ZERO;
  while (index < tokens.length) {
    const token = tokens[index];
    index += ONE;
    if (token === undefined || token.length < GIT_STATUS_PREFIX_LENGTH) {
      continue;
    }

    const status = token.slice(ZERO, GIT_STATUS_CODE_LENGTH);
    const rawPrimaryPath = token.slice(GIT_STATUS_PREFIX_LENGTH);
    let rawPreviousPath: string | undefined;

    if (isRenameOrCopyStatus(status)) {
      rawPreviousPath = tokens[index];
      index += ONE;
    }

    const pathOptions = {
      canonicalRepoTopLevel,
      ...(subpath.length > ZERO ? { subpathPrefix: subpath } : {}),
    };
    const allowedPrimaryPath = await resolveFencedGitPath(
      fence,
      rawPrimaryPath,
      pathOptions,
    );
    if (allowedPrimaryPath === null) {
      excludedStatusEntries += ONE;
      continue;
    }

    let allowedPreviousPath: string | undefined;
    if (rawPreviousPath !== undefined) {
      const resolvedPrev = await resolveFencedGitPath(
        fence,
        rawPreviousPath,
        pathOptions,
      );
      if (resolvedPrev === null) {
        excludedStatusEntries += ONE;
        continue;
      }
      allowedPreviousPath = resolvedPrev;
    }

    if (statusEntries.length >= MAX_TREE_GIT_STATUS_ENTRIES) {
      truncated = true;
      continue;
    }

    statusEntries.push({
      status,
      path: allowedPrimaryPath,
      ...(allowedPreviousPath !== undefined
        ? { previousPath: allowedPreviousPath }
        : {}),
    });
  }

  return {
    statusEntries,
    excludedStatusEntries,
    truncated,
    unavailable: false,
  };
}

function fitTreeGitInfoWithinBudget(
  initial: Extract<TreeGitInfo, { isGitRepository: true }>,
  maxBudgetBytes: number,
): Extract<TreeGitInfo, { isGitRepository: true }> {
  const statusEntries = [...initial.statusEntries];
  const recentCommits = [...initial.recentCommits];
  let diffStat = initial.diffStat;
  let truncated = initial.truncated;

  const build = (): Extract<TreeGitInfo, { isGitRepository: true }> => ({
    isGitRepository: true,
    branch: initial.branch,
    head: initial.head,
    detached: initial.detached,
    statusEntries,
    diffStat,
    recentCommits,
    excludedStatusEntries: initial.excludedStatusEntries,
    truncated,
    ...(initial.incomplete === true ? { incomplete: true } : {}),
    ...(initial.statusUnavailable === true ? { statusUnavailable: true } : {}),
    ...(initial.diffStatUnavailable === true ? { diffStatUnavailable: true } : {}),
    ...(initial.recentCommitsUnavailable === true
      ? { recentCommitsUnavailable: true }
      : {}),
  });

  let candidate = build();
  if (Buffer.byteLength(JSON.stringify(candidate), UTF8_ENCODING) <= maxBudgetBytes) {
    return candidate;
  }

  truncated = true;
  if (diffStat.length > ZERO) {
    const emptyCandidate: Extract<TreeGitInfo, { isGitRepository: true }> = {
      ...build(),
      diffStat: "",
    };
    const overhead = Buffer.byteLength(
      JSON.stringify(emptyCandidate),
      UTF8_ENCODING,
    );
    const remainingForDiffStat = maxBudgetBytes - overhead;
    if (remainingForDiffStat > ZERO) {
      diffStat = truncateTextAtLineBoundary(diffStat, remainingForDiffStat).text;
    } else {
      diffStat = "";
    }
    candidate = build();
    if (
      Buffer.byteLength(JSON.stringify(candidate), UTF8_ENCODING) <= maxBudgetBytes
    ) {
      return candidate;
    }
  }

  while (
    statusEntries.length > ZERO &&
    Buffer.byteLength(JSON.stringify(build()), UTF8_ENCODING) > maxBudgetBytes
  ) {
    statusEntries.pop();
  }

  while (
    recentCommits.length > ZERO &&
    Buffer.byteLength(JSON.stringify(build()), UTF8_ENCODING) > maxBudgetBytes
  ) {
    recentCommits.pop();
  }

  return build();
}

export async function collectTreeGitInfo(
  fence: WorkspaceFence,
  subpath: string,
  maxBudgetBytes: number,
  options: TreeGitExecutionOptions = {},
): Promise<TreeGitInfo> {
  if (!(await isInsideGitWorkTree(fence.canonicalRoot))) {
    return { isGitRepository: false };
  }

  const executeGit = options.runGit ?? runGitCommand;
  const canonicalRepoTopLevel =
    (await resolveGitTopLevel(fence.canonicalRoot)) ?? fence.canonicalRoot;
  const pathspec = subpath.length > ZERO ? subpath : ROOT_RELATIVE_PATH;

  const [branch, head, recentCommitsResult, statusResult, diffStatResult] =
    await Promise.all([
      readBranchName(fence.canonicalRoot, executeGit),
      readShortHead(fence.canonicalRoot, executeGit),
      readRecentCommits(fence.canonicalRoot, executeGit),
      readFencedStatusEntries(
        fence,
        canonicalRepoTopLevel,
        subpath,
        executeGit,
      ),
      collectFencedDiffStat(fence, {
        staged: false,
        paths: [pathspec],
        maxBytes: Math.min(MAX_TREE_GIT_DIFF_STAT_BYTES, maxBudgetBytes),
        runGit: executeGit,
      })
        .then((result) => ({ ...result, unavailable: false }))
        .catch(() => ({
          diffStat: "",
          truncated: true,
          excludedFiles: ZERO,
          unavailable: true,
        })),
    ]);

  const detached = branch === null && head !== null;
  const statusUnavailable = statusResult.unavailable;
  const diffStatUnavailable = diffStatResult.unavailable;
  const recentCommitsUnavailable = head !== null && recentCommitsResult.failed;
  const incomplete =
    statusUnavailable || diffStatUnavailable || recentCommitsUnavailable;

  const rawInfo: Extract<TreeGitInfo, { isGitRepository: true }> = {
    isGitRepository: true,
    branch,
    head,
    detached,
    statusEntries: statusResult.statusEntries,
    diffStat: diffStatResult.diffStat,
    recentCommits: recentCommitsResult.commits,
    excludedStatusEntries: statusResult.excludedStatusEntries,
    truncated: statusResult.truncated || diffStatResult.truncated || incomplete,
    ...(incomplete ? { incomplete: true } : {}),
    ...(statusUnavailable ? { statusUnavailable: true } : {}),
    ...(diffStatUnavailable ? { diffStatUnavailable: true } : {}),
    ...(recentCommitsUnavailable ? { recentCommitsUnavailable: true } : {}),
  };

  return fitTreeGitInfoWithinBudget(rawInfo, maxBudgetBytes);
}
