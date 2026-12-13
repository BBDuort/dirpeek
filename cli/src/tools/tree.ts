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
import { splitTextLines } from "./lineSplitter.js";
import { collectTreeGitInfo } from "./treeGit.js";

export interface TreeToolExecutionOptions {
  readonly runGit?: GitCommandRunner;
}

const JSON_ESCAPED_NEWLINE_BYTES = Buffer.byteLength(
  JSON.stringify(NEWLINE_CHAR),
  UTF8_ENCODING,
) - MIN_QUOTED_TOKEN_LENGTH;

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
    const lineCount = splitTextLines(buffer.toString(UTF8_ENCODING)).length;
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
            truncated: true,
            byteLength: DEFAULT_RESPONSE_BYTE_BUDGET,
            git,
          }),
          UTF8_ENCODING,
        ) + measureJsonStringContentBytes(rootLabel)
      : Buffer.byteLength(rootLabel, UTF8_ENCODING);

  let entryCount = ZERO;
  let treeTruncated = false;
  const visitedDirs = new Set<string>([resolved.canonicalPath]);

  async function walk(
    canonicalDirPath: string,
    relativeDirPath: string,
    depth: number,
  ): Promise<void> {
    if (depth > maxDepth || treeTruncated) {
      return;
    }

    const entries = await fence.listAllowedDirectoryEntries(canonicalDirPath, relativeDirPath);
    for (const entry of entries) {
      if (entryCount >= maxEntries) {
        treeTruncated = true;
        return;
      }

      const indent = TREE_INDENT_UNIT.repeat(depth);
      const suffix = entry.isDirectory ? POSIX_SEPARATOR : "";
      const statAnnotation =
        includeStats && entry.isFile ? await formatFileStatAnnotation(entry) : "";
      const line = `${indent}${entry.name}${suffix}${statAnnotation}`;
      const lineBytes =
        git !== undefined
          ? JSON_ESCAPED_NEWLINE_BYTES + measureJsonStringContentBytes(line)
          : Buffer.byteLength(`${NEWLINE_CHAR}${line}`, UTF8_ENCODING);
      if (currentBytes + lineBytes > DEFAULT_RESPONSE_BYTE_BUDGET) {
        treeTruncated = true;
        return;
      }

      lines.push(line);
      currentBytes += lineBytes;
      entryCount += ONE;

      if (entry.isDirectory && depth < maxDepth && !visitedDirs.has(entry.canonicalPath)) {
        visitedDirs.add(entry.canonicalPath);
        await walk(entry.canonicalPath, entry.relativePath, depth + ONE);
        if (treeTruncated) {
          return;
        }
      }
    }
  }

  if (maxDepth >= ONE) {
    await walk(resolved.canonicalPath, resolved.relativePath, ONE);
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
