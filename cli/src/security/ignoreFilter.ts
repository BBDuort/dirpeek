import fs from "node:fs/promises";
import path from "node:path";
import { MAX_GITIGNORE_FILE_BYTES } from "@dirpeek/shared";
import ignoreModule, { type Ignore } from "ignore";
import {
  GITIGNORE_FILENAME,
  GITIGNORE_STAT_RACY_WINDOW_MS,
  NANOSECONDS_PER_MILLISECOND,
  ONE,
  POSIX_SEPARATOR,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { isCanonicalPathInsideRoot, toPosixRelativePath } from "./pathGuard.js";

const createIgnore = ignoreModule as unknown as () => Ignore;
const MAX_GITIGNORE_FILE_BYTES_BIGINT = BigInt(MAX_GITIGNORE_FILE_BYTES);

export interface IgnoreFilter {
  isIgnored(relativePosixPath: string, isDirectory: boolean): Promise<boolean>;
}

interface ScopedMatcher {
  scopePrefix: string;
  matcher: Ignore | null;
}

type CachedDirMatcher =
  | {
      readonly exists: false;
      readonly matcher: null;
    }
  | {
      readonly exists: true;
      readonly ino: bigint;
      readonly size: bigint;
      readonly mtimeNs: bigint;
      readonly ctimeNs: bigint;
      readonly loadedAtMs: number;
      readonly content: string;
      readonly matcher: Ignore;
    };

function isMissingFileError(error: unknown): boolean {
  const nodeError = error as NodeJS.ErrnoException;
  return nodeError.code === "ENOENT" || nodeError.code === "ENOTDIR";
}

async function readBoundedRegularFile(
  filePath: string,
  maxBytes: number,
): Promise<string | null> {
  const handle = await fs.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(maxBytes + ONE);
    let totalRead = ZERO;
    while (totalRead <= maxBytes) {
      const { bytesRead } = await handle.read(
        buffer,
        totalRead,
        buffer.byteLength - totalRead,
        totalRead,
      );
      if (bytesRead === ZERO) {
        break;
      }
      totalRead += bytesRead;
    }
    if (totalRead > maxBytes) {
      return null;
    }
    return buffer.subarray(ZERO, totalRead).toString(UTF8_ENCODING);
  } finally {
    await handle.close();
  }
}

export function createIgnoreFilter(canonicalRoot: string): IgnoreFilter {
  const dirMatcherCache = new Map<string, CachedDirMatcher>();

  async function loadDirMatcher(relativeDir: string): Promise<Ignore | null> {
    const rawDirPath =
      relativeDir === ""
        ? canonicalRoot
        : path.join(canonicalRoot, relativeDir);

    let canonicalDir: string;
    try {
      canonicalDir = await fs.realpath(rawDirPath);
    } catch (error) {
      if (isMissingFileError(error)) {
        dirMatcherCache.set(relativeDir, { exists: false, matcher: null });
        return null;
      }
      throw error;
    }

    if (!isCanonicalPathInsideRoot(canonicalRoot, canonicalDir)) {
      dirMatcherCache.set(relativeDir, { exists: false, matcher: null });
      return null;
    }

    const gitignorePath = path.join(canonicalDir, GITIGNORE_FILENAME);

    let stats;
    try {
      stats = await fs.lstat(gitignorePath, { bigint: true });
    } catch (error) {
      if (isMissingFileError(error)) {
        dirMatcherCache.set(relativeDir, { exists: false, matcher: null });
        return null;
      }
      throw error;
    }

    if (
      stats.isSymbolicLink() ||
      !stats.isFile() ||
      stats.size > MAX_GITIGNORE_FILE_BYTES_BIGINT
    ) {
      dirMatcherCache.set(relativeDir, { exists: false, matcher: null });
      return null;
    }

    const cached = dirMatcherCache.get(relativeDir);
    const statMatches =
      cached !== undefined &&
      cached.exists &&
      cached.ino === stats.ino &&
      cached.size === stats.size &&
      cached.mtimeNs === stats.mtimeNs &&
      cached.ctimeNs === stats.ctimeNs;

    if (statMatches) {
      const mtimeMs = Number(stats.mtimeNs / NANOSECONDS_PER_MILLISECOND);
      if (cached.loadedAtMs - mtimeMs > GITIGNORE_STAT_RACY_WINDOW_MS) {
        return cached.matcher;
      }
    }

    let content: string | null;
    try {
      content = await readBoundedRegularFile(
        gitignorePath,
        MAX_GITIGNORE_FILE_BYTES,
      );
    } catch (error) {
      if (isMissingFileError(error)) {
        dirMatcherCache.set(relativeDir, { exists: false, matcher: null });
        return null;
      }
      throw error;
    }

    if (content === null) {
      dirMatcherCache.set(relativeDir, { exists: false, matcher: null });
      return null;
    }

    const nowMs = Date.now();
    if (statMatches && cached.content === content) {
      dirMatcherCache.set(relativeDir, {
        ...cached,
        loadedAtMs: nowMs,
      });
      return cached.matcher;
    }

    const matcher = createIgnore();
    matcher.add(content);
    dirMatcherCache.set(relativeDir, {
      exists: true,
      ino: stats.ino,
      size: stats.size,
      mtimeNs: stats.mtimeNs,
      ctimeNs: stats.ctimeNs,
      loadedAtMs: nowMs,
      content,
      matcher,
    });
    return matcher;
  }

  async function getMatchersForPath(
    segments: readonly string[],
  ): Promise<readonly ScopedMatcher[]> {
    const scopes: string[] = [""];
    let currentScope = "";
    for (let index = ZERO; index < segments.length - ONE; index += ONE) {
      const segment = segments[index];
      if (segment === undefined) {
        continue;
      }
      currentScope =
        currentScope === ""
          ? segment
          : `${currentScope}${POSIX_SEPARATOR}${segment}`;
      scopes.push(currentScope);
    }

    const matchers = await Promise.all(
      scopes.map(
        async (scopePrefix): Promise<ScopedMatcher> => ({
          scopePrefix,
          matcher: await loadDirMatcher(scopePrefix),
        }),
      ),
    );
    return matchers;
  }

  async function isCandidateIgnored(
    matchers: readonly ScopedMatcher[],
    candidateRelPath: string,
    candidateIsDir: boolean,
  ): Promise<boolean> {
    let ignored = false;
    for (const { scopePrefix, matcher } of matchers) {
      if (matcher === null) {
        continue;
      }
      const relativeToScope =
        scopePrefix === ""
          ? candidateRelPath
          : candidateRelPath.startsWith(`${scopePrefix}${POSIX_SEPARATOR}`)
            ? candidateRelPath.slice(scopePrefix.length + ONE)
            : "";
      if (relativeToScope === "") {
        continue;
      }
      const pathForIgnore = candidateIsDir
        ? `${relativeToScope}${POSIX_SEPARATOR}`
        : relativeToScope;
      const result = matcher.test(pathForIgnore);
      if (result.ignored) {
        ignored = true;
      } else if (result.unignored) {
        ignored = false;
      }
    }
    return ignored;
  }

  return {
    async isIgnored(
      relativePosixPath: string,
      isDirectory: boolean,
    ): Promise<boolean> {
      const normalized = toPosixRelativePath(relativePosixPath);
      if (normalized === "") {
        return false;
      }
      const segments = normalized.split(POSIX_SEPARATOR);
      const matchers = await getMatchersForPath(segments);

      let prefix = "";
      for (let index = ZERO; index < segments.length; index += ONE) {
        const segment = segments[index];
        if (segment === undefined) {
          continue;
        }
        prefix =
          prefix === "" ? segment : `${prefix}${POSIX_SEPARATOR}${segment}`;
        const isLastSegment = index === segments.length - ONE;
        const segmentIsDir = isLastSegment ? isDirectory : true;
        if (await isCandidateIgnored(matchers, prefix, segmentIsDir)) {
          return true;
        }
      }

      return false;
    },
  };
}
