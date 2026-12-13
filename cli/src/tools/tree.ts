import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  DEFAULT_TREE_DEPTH,
  DEFAULT_TREE_ENTRIES,
  MAX_TREE_DEPTH,
  MAX_TREE_ENTRIES,
  type TreeToolInput,
  type TreeToolOutput,
} from "@dirpeek/shared";
import {
  MIN_TREE_DEPTH,
  MIN_TREE_ENTRIES,
  NEWLINE_CHAR,
  ONE,
  POSIX_SEPARATOR,
  ROOT_RELATIVE_PATH,
  TREE_INDENT_UNIT,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { SecurityFenceError } from "../errors.js";
import { type WorkspaceFence } from "../security/workspaceFence.js";

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined) {
    return fallback;
  }
  const floored = Math.floor(value);
  return Math.min(max, Math.max(min, floored));
}

export async function executeTreeTool(
  fence: WorkspaceFence,
  input: TreeToolInput = {},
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

  const rootLabel = resolved.relativePath === "" ? ROOT_RELATIVE_PATH : resolved.relativePath;
  const lines: string[] = [rootLabel];
  let currentBytes = Buffer.byteLength(rootLabel, UTF8_ENCODING);
  let entryCount = ZERO;
  let truncated = false;
  const visitedDirs = new Set<string>([resolved.canonicalPath]);

  async function walk(
    canonicalDirPath: string,
    relativeDirPath: string,
    depth: number,
  ): Promise<void> {
    if (depth > maxDepth || truncated) {
      return;
    }

    const entries = await fence.listAllowedDirectoryEntries(canonicalDirPath, relativeDirPath);
    for (const entry of entries) {
      if (entryCount >= maxEntries) {
        truncated = true;
        return;
      }

      const indent = TREE_INDENT_UNIT.repeat(depth);
      const suffix = entry.isDirectory ? POSIX_SEPARATOR : "";
      const line = `${indent}${entry.name}${suffix}`;
      const lineBytes = Buffer.byteLength(`${NEWLINE_CHAR}${line}`, UTF8_ENCODING);
      if (currentBytes + lineBytes > DEFAULT_RESPONSE_BYTE_BUDGET) {
        truncated = true;
        return;
      }

      lines.push(line);
      currentBytes += lineBytes;
      entryCount += ONE;

      if (entry.isDirectory && depth < maxDepth && !visitedDirs.has(entry.canonicalPath)) {
        visitedDirs.add(entry.canonicalPath);
        await walk(entry.canonicalPath, entry.relativePath, depth + ONE);
        if (truncated) {
          return;
        }
      }
    }
  }

  if (maxDepth >= ONE) {
    await walk(resolved.canonicalPath, resolved.relativePath, ONE);
  }

  const tree = lines.join(NEWLINE_CHAR);
  return {
    root: rootLabel,
    tree,
    entryCount,
    truncated,
    byteLength: Buffer.byteLength(tree, UTF8_ENCODING),
  };
}
