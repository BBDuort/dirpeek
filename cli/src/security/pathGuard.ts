import fs from "node:fs/promises";
import path from "node:path";
import {
  CURRENT_DIR_PREFIX,
  NULL_CHAR,
  ONE,
  PARENT_DIR_POSIX_PREFIX,
  PARENT_SEGMENT,
  POSIX_SEPARATOR,
  ROOT_RELATIVE_PATH,
  ZERO,
} from "../constants.js";
import { SecurityFenceError } from "../errors.js";

export interface ContainedPath {
  canonicalPath: string;
  relativePath: string;
  lexicalRelativePath: string;
}

export function toPosixRelativePath(inputPath: string): string {
  const withForwardSlashes = inputPath.replaceAll("\\", POSIX_SEPARATOR);
  const withoutLeadingSlash = withForwardSlashes.startsWith(POSIX_SEPARATOR)
    ? withForwardSlashes.slice(ONE)
    : withForwardSlashes;
  const withoutCurrentPrefix = withoutLeadingSlash.startsWith(CURRENT_DIR_PREFIX)
    ? withoutLeadingSlash.slice(CURRENT_DIR_PREFIX.length)
    : withoutLeadingSlash;
  const trimmedTrailing =
    withoutCurrentPrefix.length > ONE && withoutCurrentPrefix.endsWith(POSIX_SEPARATOR)
      ? withoutCurrentPrefix.slice(ZERO, withoutCurrentPrefix.length - ONE)
      : withoutCurrentPrefix;
  if (trimmedTrailing === ROOT_RELATIVE_PATH || trimmedTrailing === "") {
    return "";
  }
  return trimmedTrailing;
}

export function isCanonicalPathInsideRoot(canonicalRoot: string, canonicalTarget: string): boolean {
  const rel = path.relative(canonicalRoot, canonicalTarget);
  if (rel === "") {
    return true;
  }
  if (rel === PARENT_SEGMENT) {
    return false;
  }
  if (rel.startsWith(PARENT_SEGMENT + path.sep) || rel.startsWith(PARENT_DIR_POSIX_PREFIX)) {
    return false;
  }
  if (path.isAbsolute(rel)) {
    return false;
  }
  return true;
}

export async function resolveWorkspaceRoot(workspaceRoot: string): Promise<string> {
  const resolved = path.resolve(workspaceRoot);
  const canonicalRoot = await fs.realpath(resolved);
  const rootStat = await fs.stat(canonicalRoot);
  if (!rootStat.isDirectory()) {
    throw new SecurityFenceError(
      "NOT_A_DIRECTORY",
      `Workspace root is not a directory: ${workspaceRoot}`,
      workspaceRoot,
    );
  }
  return canonicalRoot;
}

function assertCleanRequestedPath(requestedPath: string): void {
  if (requestedPath.includes(NULL_CHAR)) {
    throw new SecurityFenceError(
      "PATH_TRAVERSAL",
      "Path contains null byte",
      requestedPath,
    );
  }
  if (path.isAbsolute(requestedPath)) {
    throw new SecurityFenceError(
      "PATH_TRAVERSAL",
      `Absolute paths are not allowed: ${requestedPath}`,
      requestedPath,
    );
  }
  const normalizedSeparators = requestedPath.replaceAll("\\", POSIX_SEPARATOR);
  const segments = normalizedSeparators.split(POSIX_SEPARATOR);
  for (const segment of segments) {
    if (segment === PARENT_SEGMENT) {
      throw new SecurityFenceError(
        "PATH_TRAVERSAL",
        `Path traversal segment is not allowed: ${requestedPath}`,
        requestedPath,
      );
    }
  }
}

export async function resolveContainedPath(
  canonicalRoot: string,
  requestedPath?: string,
): Promise<ContainedPath> {
  const rawInput = requestedPath === undefined || requestedPath === "" ? ROOT_RELATIVE_PATH : requestedPath;
  assertCleanRequestedPath(rawInput);

  const candidatePath = path.resolve(canonicalRoot, rawInput);
  if (!isCanonicalPathInsideRoot(canonicalRoot, candidatePath)) {
    throw new SecurityFenceError(
      "PATH_TRAVERSAL",
      `Requested path escapes workspace root: ${rawInput}`,
      rawInput,
    );
  }

  let canonicalPath: string;
  try {
    canonicalPath = await fs.realpath(candidatePath);
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code === "ENOENT") {
      throw new SecurityFenceError(
        "NOT_FOUND",
        `Path not found: ${rawInput}`,
        rawInput,
      );
    }
    throw error;
  }

  if (!isCanonicalPathInsideRoot(canonicalRoot, canonicalPath)) {
    throw new SecurityFenceError(
      "SYMLINK_ESCAPE",
      `Symlink target resolves outside workspace root: ${rawInput}`,
      rawInput,
    );
  }

  return {
    canonicalPath,
    relativePath: toPosixRelativePath(path.relative(canonicalRoot, canonicalPath)),
    lexicalRelativePath: toPosixRelativePath(path.relative(canonicalRoot, candidatePath)),
  };
}
