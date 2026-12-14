import fs from "node:fs/promises";
import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  DEFAULT_TREE_DEPTH,
  DEFAULT_TREE_ENTRIES,
  MAX_SCANNABLE_FILE_BYTES,
  MAX_TREE_DEPTH,
  MAX_TREE_ENTRIES,
  type TreeGitInfo,
  type TreeToolInput,
  type TreeToolOutput,
} from "@dirpeek/shared";
import {
  CONTROL_CHAR_LF,
  MIN_QUOTED_TOKEN_LENGTH,
  MIN_TREE_DEPTH,
  MIN_TREE_ENTRIES,
  NEWLINE_CHAR,
  ONE,
  POSIX_SEPARATOR,
  ROOT_RELATIVE_PATH,
  TREE_GIT_MAX_BUDGET_DIVISOR,
  TREE_INDENT_UNIT,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { SecurityFenceError } from "../errors.js";
import { hasBinaryExtension, isBinaryBuffer } from "../security/binaryGuard.js";
import {
  type AllowedDirectoryEntry,
  type WorkspaceFence,
} from "../security/workspaceFence.js";
import { clampInteger } from "./bounds.js";
import { type GitCommandRunner } from "./gitFence.js";
import { compileGlobMatcher } from "./glob.js";
import { walkTree } from "./treeWalk.js";
import { collectTreeGitInfo } from "./treeGit.js";

export interface TreeToolExecutionOptions {
  readonly runGit?: GitCommandRunner;
}

const JSON_ESCAPED_NEWLINE_BYTES = Buffer.byteLength(
  JSON.stringify(NEWLINE_CHAR),
  UTF8_ENCODING,
) - MIN_QUOTED_TOKEN_LENGTH;

function countLines(buffer: Buffer): number {
  let count = ZERO;
  for (let index = ZERO; index < buffer.length; index += ONE) {
    if (buffer[index] === CONTROL_CHAR_LF) {
      count += ONE;
    }
  }
  return buffer.length === ZERO || buffer[buffer.length - ONE] === CONTROL_CHAR_LF
    ? count
    : count + ONE;
}

async function formatFileStatAnnotation(
  entry: AllowedDirectoryEntry,
): Promise<string> {
  const sizeLabel = `${entry.sizeBytes}B`;
  if (
    entry.sizeBytes > MAX_SCANNABLE_FILE_BYTES ||
    hasBinaryExtension(entry.relativePath) ||
    hasBinaryExtension(entry.canonicalPath)
  ) {
    return ` (${sizeLabel})`;
  }

  if (entry.sizeBytes === ZERO) {
    return ` (${ZERO} lines, ${sizeLabel})`;
  }

  try {
    const buffer = await fs.readFile(entry.canonicalPath);
    if (isBinaryBuffer(buffer)) {
      return ` (${sizeLabel})`;
    }
    const lineCount = countLines(buffer);
    const lineLabel = lineCount === ONE ? "line" : "lines";
    return ` (${lineCount} ${lineLabel}, ${sizeLabel})`;
  } catch {
    return ` (${sizeLabel})`;
  }
}

function measureJsonStringContentBytes(value: string): number {
  return Buffer.byteLength(JSON.stringify(value), UTF8_ENCODING) - MIN_QUOTED_TOKEN_LENGTH;
}

export async function executeTreeTool(
  fence: WorkspaceFence,
  input: TreeToolInput = {},
  options: TreeToolExecutionOptions = {},
): Promise<TreeToolOutput> {
  const matcher = input.glob === undefined ? undefined : compileGlobMatcher(input.glob);
  const resolved = await fence.resolveAllowedPath(input.subpath);
  if (!resolved.isDirectory) {
    throw new SecurityFenceError(
      "NOT_A_DIRECTORY",
      `Target path is not a directory: ${resolved.relativePath || ROOT_RELATIVE_PATH}`,
      resolved.relativePath || ROOT_RELATIVE_PATH,
    );
  }

  const maxDepth = clampInteger(input.depth, DEFAULT_TREE_DEPTH, MIN_TREE_DEPTH, MAX_TREE_DEPTH);
  const maxEntries = clampInteger(
    input.maxEntries,
    DEFAULT_TREE_ENTRIES,
    MIN_TREE_ENTRIES,
    MAX_TREE_ENTRIES,
  );
  const includeStats = input.includeStats ?? false;
  const includeGit = input.includeGit ?? false;

  const git: TreeGitInfo | undefined = includeGit
    ? await collectTreeGitInfo(
        fence,
        resolved.relativePath,
        Math.floor(DEFAULT_RESPONSE_BYTE_BUDGET / TREE_GIT_MAX_BUDGET_DIVISOR),
        options.runGit !== undefined ? { runGit: options.runGit } : {},
      )
    : undefined;

  const rootLabel = resolved.relativePath === "" ? ROOT_RELATIVE_PATH : resolved.relativePath;
  const lines: string[] = [rootLabel];
  let currentBytes =
    git !== undefined
      ? Buffer.byteLength(
          JSON.stringify({
            root: rootLabel,
            tree: "",
            entryCount: MAX_TREE_ENTRIES,
            truncated: false,
            byteLength: DEFAULT_RESPONSE_BYTE_BUDGET,
            git,
          }),
          UTF8_ENCODING,
        ) + measureJsonStringContentBytes(rootLabel)
      : Buffer.byteLength(rootLabel, UTF8_ENCODING);

  let entryCount = ZERO;
  let treeTruncated = false;
  for await (const { entry, depth, childCount } of walkTree(fence, resolved, maxDepth, matcher)) {
    if (entryCount >= maxEntries) {
      treeTruncated = true;
      break;
    }

    const indent = TREE_INDENT_UNIT.repeat(depth);
    const suffix = entry.isDirectory ? POSIX_SEPARATOR : "";
    const items = childCount === ONE ? "item" : "items";
    const folded = childCount > ZERO ? ` (${childCount} ${items})` : "";
    const stats = includeStats && entry.isFile ? await formatFileStatAnnotation(entry) : "";
    const line = `${indent}${entry.name}${suffix}${folded}${stats}`;
    const lineBytes =
      git !== undefined
        ? JSON_ESCAPED_NEWLINE_BYTES + measureJsonStringContentBytes(line)
        : Buffer.byteLength(`${NEWLINE_CHAR}${line}`, UTF8_ENCODING);
    if (currentBytes + lineBytes > DEFAULT_RESPONSE_BYTE_BUDGET) {
      treeTruncated = true;
      break;
    }

    lines.push(line);
    currentBytes += lineBytes;
    entryCount += ONE;
  }

  const tree = lines.join(NEWLINE_CHAR);
  if (git === undefined) {
    return {
      root: rootLabel,
      tree,
      entryCount,
      truncated: treeTruncated,
      byteLength: Buffer.byteLength(tree, UTF8_ENCODING),
    };
  }

  const truncated = treeTruncated || (git.isGitRepository && git.truncated);
  const output: TreeToolOutput = {
    root: rootLabel,
    tree,
    entryCount,
    truncated,
    byteLength: ZERO,
    git,
  };
  output.byteLength = Buffer.byteLength(JSON.stringify(output), UTF8_ENCODING);
  return output;
}
