import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  type GitDiffToolOutput,
  type OutlineToolOutput,
  type ReadLinesItemOutput,
  type ReadLinesToolOutput,
  type TreeGitInfo,
  type TreeToolOutput,
} from "@dirpeek/shared";
import { NEWLINE_CHAR, ZERO } from "../constants.js";
import { TRUNCATED } from "./constants.js";
import { boundedLines, joinBlocks } from "./presentBudget.js";

function presentTreeGit(git: TreeGitInfo): string {
  if (!git.isGitRepository) {
    return "[git]\nnot a git repository";
  }

  const state = [
    git.branch && `branch=${git.branch}`,
    git.head && `head=${git.head}`,
    git.detached && "detached",
    git.excludedStatusEntries && `excludedStatusEntries=${git.excludedStatusEntries}`,
    git.incomplete && "incomplete",
    git.statusUnavailable && "statusUnavailable",
    git.diffStatUnavailable && "diffStatUnavailable",
    git.recentCommitsUnavailable && "recentCommitsUnavailable",
  ].filter(Boolean).join(" ");
  const status = git.statusEntries.map(({ status, path, previousPath }) =>
    `${status} ${previousPath ? previousPath + " -> " : ""}${path}`
  );
  const commits = git.recentCommits.map(({ hash, subject }) => `${hash} ${subject}`);
  return joinBlocks(
    "[git]",
    state,
    status.join(NEWLINE_CHAR),
    git.diffStat,
    commits.length ? "recent:" : "",
    commits.join(NEWLINE_CHAR),
  );
}

export function presentTree(result: TreeToolOutput): string {
  const git = result.git ? presentTreeGit(result.git) : "";
  return boundedLines(result.tree, result.truncated, "", git);
}

export function presentOutline(result: OutlineToolOutput): string {
  const flags = [
    result.truncated && "truncated",
    result.skippedFiles && `skipped=${result.skippedFiles}`,
  ].filter(Boolean).join("; ");
  const body = result.outline || "(no outline symbols found)";
  return flags ? `${body}${result.outline ? NEWLINE_CHAR : " "}[${flags}]` : body;
}

function presentReadItem(item: ReadLinesItemOutput): string {
  const target = item.symbol ? `${item.path}#${item.symbol}` : item.path;
  if (item.error !== undefined) {
    return `=== ${target} [error] ===\n${item.error}`;
  }
  const range = [
    `L${item.startLine}-${item.endLine}/${item.totalLines}`,
    item.nextStartLine && `nextStartLine=${item.nextStartLine}`,
    item.lineTruncated && "lineTruncated",
    item.oversizedLines?.length && `oversized=L${item.oversizedLines.join(",L")}`,
  ].filter(Boolean).join(" ");
  return `=== ${target} [${range}] ===\n${item.content || "(empty)"}`;
}

export function presentReadLines(result: ReadLinesToolOutput): string {
  const blocks = result.items.map(presentReadItem);
  if (result.remainingItems > ZERO) {
    blocks.push(`[truncated; remainingItems=${result.remainingItems}]`);
  } else if (result.truncated && !result.items.some(item => item.nextStartLine || item.lineTruncated)) {
    blocks.push(TRUNCATED);
  }
  return blocks.join(NEWLINE_CHAR);
}

export function presentGitDiff(
  result: GitDiffToolOutput,
  maxBytes = DEFAULT_RESPONSE_BYTE_BUDGET,
): string {
  if (!result.isGitRepository) {
    return result.message || "Workspace is not a Git repository.";
  }

  const info = result.commitInfo;
  const metadata = [
    result.staged && "staged",
    result.baseRef && `baseRef=${result.baseRef}`,
    result.commit && `commit=${result.commit}`,
    info && result.commit?.toLowerCase() !== info.hash.toLowerCase() && info.hash,
    info && `${info.date} ${info.subject}`,
    result.statOnly && "statOnly",
    result.includeUntracked && "includeUntracked",
    result.excludedFiles && `excluded=${result.excludedFiles}`,
  ].filter(Boolean).join(" ");
  const untracked = !result.includeUntracked && result.untrackedFiles?.length
    ? `untracked:\n${result.untrackedFiles.join(NEWLINE_CHAR)}`
    : "";
  const body = joinBlocks(result.diff, untracked) || "(no changes)";
  return boundedLines(
    body,
    result.truncated,
    metadata ? `[${metadata}]` : "",
    "",
    Math.max(DEFAULT_RESPONSE_BYTE_BUDGET, maxBytes),
  );
}
