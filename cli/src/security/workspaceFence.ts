import fs from "node:fs/promises";
import path from "node:path";
import { MAX_SCANNABLE_FILE_BYTES } from "@dirpeek/shared";
import { ONE, POSIX_SEPARATOR, ROOT_RELATIVE_PATH, ZERO } from "../constants.js";
import { SecurityFenceError } from "../errors.js";
import { assertTextFile } from "./binaryGuard.js";
import { createIgnoreFilter } from "./ignoreFilter.js";
import {
  isCanonicalPathInsideRoot,
  resolveContainedPath,
  resolveWorkspaceRoot,
  toPosixRelativePath,
} from "./pathGuard.js";
import { isSecretDeniedPath } from "./secretDenylist.js";

export interface ResolvedWorkspacePath {
  canonicalPath: string;
  relativePath: string;
  isDirectory: boolean;
  isFile: boolean;
  sizeBytes: number;
}

export interface AllowedDirectoryEntry {
  name: string;
  relativePath: string;
  canonicalPath: string;
  isDirectory: boolean;
  isFile: boolean;
  sizeBytes: number;
}

export interface WorkspaceFence {
  readonly canonicalRoot: string;
  resolveAllowedPath(requestedPath?: string): Promise<ResolvedWorkspacePath>;
  isPathAllowed(relativePosixPath: string, isDirectory: boolean): Promise<boolean>;
  assertReadableTextFile(requestedPath: string, maxFileBytes?: number): Promise<ResolvedWorkspacePath>;
  listAllowedDirectoryEntries(
    canonicalDirPath: string,
    relativeDirPath: string,
  ): Promise<readonly AllowedDirectoryEntry[]>;
}

export async function createWorkspaceFence(workspaceRoot: string): Promise<WorkspaceFence> {
  const canonicalRoot = await resolveWorkspaceRoot(workspaceRoot);
  const ignoreFilter = createIgnoreFilter(canonicalRoot);

  async function isPathAllowed(relativePosixPath: string, isDirectory: boolean): Promise<boolean> {
    const normalized = toPosixRelativePath(relativePosixPath);
    if (isSecretDeniedPath(normalized)) {
      return false;
    }
    if (normalized === "") {
      return true;
    }
    return !(await ignoreFilter.isIgnored(normalized, isDirectory));
  }

  async function resolveAllowedPath(requestedPath?: string): Promise<ResolvedWorkspacePath> {
    const contained = await resolveContainedPath(canonicalRoot, requestedPath);
    const displayPath = contained.relativePath === "" ? ROOT_RELATIVE_PATH : contained.relativePath;

    if (
      isSecretDeniedPath(contained.lexicalRelativePath) ||
      isSecretDeniedPath(contained.relativePath)
    ) {
      throw new SecurityFenceError(
        "SECRET_DENIED",
        `Access denied by secret denylist: ${displayPath}`,
        displayPath,
      );
    }

    const stats = await fs.stat(contained.canonicalPath);
    const isDirectory = stats.isDirectory();
    const isFile = stats.isFile();

    const lexicalIgnored =
      contained.lexicalRelativePath !== "" &&
      (await ignoreFilter.isIgnored(contained.lexicalRelativePath, isDirectory));
    const canonicalIgnored =
      contained.relativePath !== "" &&
      (await ignoreFilter.isIgnored(contained.relativePath, isDirectory));

    if (lexicalIgnored || canonicalIgnored) {
      throw new SecurityFenceError(
        "IGNORED_PATH",
        `Path is excluded by .gitignore: ${displayPath}`,
        displayPath,
      );
    }

    return {
      canonicalPath: contained.canonicalPath,
      relativePath: contained.relativePath,
      isDirectory,
      isFile,
      sizeBytes: stats.size,
    };
  }

  async function assertReadableTextFile(
    requestedPath: string,
    maxFileBytes: number = MAX_SCANNABLE_FILE_BYTES,
  ): Promise<ResolvedWorkspacePath> {
    const resolved = await resolveAllowedPath(requestedPath);
    if (!resolved.isFile) {
      throw new SecurityFenceError(
        "NOT_A_FILE",
        `Target path is not a regular file: ${resolved.relativePath}`,
        resolved.relativePath,
      );
    }
    if (resolved.sizeBytes > maxFileBytes) {
      throw new SecurityFenceError(
        "FILE_TOO_LARGE",
        `File exceeds byte limit (${resolved.sizeBytes} > ${maxFileBytes}): ${resolved.relativePath}`,
        resolved.relativePath,
      );
    }
    await assertTextFile(resolved.canonicalPath, resolved.relativePath);
    return resolved;
  }

  async function listAllowedDirectoryEntries(
    canonicalDirPath: string,
    relativeDirPath: string,
  ): Promise<readonly AllowedDirectoryEntry[]> {
    const rawEntries = await fs.readdir(canonicalDirPath, { withFileTypes: true });
    rawEntries.sort((left, right) =>
      left.name < right.name ? -ONE : left.name > right.name ? ONE : ZERO,
    );

    const allowedEntries: AllowedDirectoryEntry[] = [];
    for (const dirent of rawEntries) {
      const lexicalRel =
        relativeDirPath === ""
          ? dirent.name
          : `${relativeDirPath}${POSIX_SEPARATOR}${dirent.name}`;
      if (isSecretDeniedPath(lexicalRel)) {
        continue;
      }

      const candidatePath = path.join(canonicalDirPath, dirent.name);
      let canonicalEntryPath: string;
      let isDirectory: boolean;
      let isFile: boolean;
      let sizeBytes: number;

      try {
        canonicalEntryPath = await fs.realpath(candidatePath);
        if (!isCanonicalPathInsideRoot(canonicalRoot, canonicalEntryPath)) {
          continue;
        }
        const canonicalRel = toPosixRelativePath(path.relative(canonicalRoot, canonicalEntryPath));
        if (isSecretDeniedPath(canonicalRel)) {
          continue;
        }
        const entryStat = await fs.stat(canonicalEntryPath);
        isDirectory = entryStat.isDirectory();
        isFile = entryStat.isFile();
        sizeBytes = entryStat.size;
        if (!isDirectory && !isFile) {
          continue;
        }
        if (await ignoreFilter.isIgnored(lexicalRel, isDirectory)) {
          continue;
        }
        if (canonicalRel !== lexicalRel && (await ignoreFilter.isIgnored(canonicalRel, isDirectory))) {
          continue;
        }
      } catch {
        continue;
      }

      allowedEntries.push({
        name: dirent.name,
        relativePath: lexicalRel,
        canonicalPath: canonicalEntryPath,
        isDirectory,
        isFile,
        sizeBytes,
      });
    }

    return allowedEntries;
  }

  return {
    canonicalRoot,
    resolveAllowedPath,
    isPathAllowed,
    assertReadableTextFile,
    listAllowedDirectoryEntries,
  };
}
