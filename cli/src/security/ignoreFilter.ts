import fs from "node:fs/promises";
import path from "node:path";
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
import { toPosixRelativePath } from "./pathGuard.js";

const createIgnore = ignoreModule as unknown as () => Ignore;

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

export function createIgnoreFilter(canonicalRoot: string): IgnoreFilter {
  const dirMatcherCache = new Map<string, CachedDirMatcher>();

  async function loadDirMatcher(relativeDir: string): Promise<Ignore | null> {
    const gitignorePath =
      relativeDir === ""
        ? path.join(canonicalRoot, GITIGNORE_FILENAME)
        : path.join(canonicalRoot, relativeDir, GITIGNORE_FILENAME);

    let stats;
    try {
      stats = await fs.stat(gitignorePath, { bigint: true });
    } catch (error) {
      if (isMissingFileError(error)) {
        dirMatcherCache.set(relativeDir, { exists: false, matcher: null });
        return null;
      }
      throw error;
    }

    if (!stats.isFile()) {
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

    let content: string;
    try {
      content = await fs.readFile(gitignorePath, UTF8_ENCODING);
    } catch (error) {
      if (isMissingFileError(error)) {
        dirMatcherCache.set(relativeDir, { exists: false, matcher: null });
        return null;
      }
      throw error;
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

  async function getMatchersForPath(segments: readonly string[]): Promise<readonly ScopedMatcher[]> {
    const scopes: string[] = [""];
    let currentScope = "";
    for (let index = ZERO; index < segments.length - ONE; index += ONE) {
      const segment = segments[index];
      if (segment === undefined) {
        continue;
      }
      currentScope = currentScope === "" ? segment : `${currentScope}${POSIX_SEPARATOR}${segment}`;
      scopes.push(currentScope);
    }

    const matchers = await Promise.all(
      scopes.map(async (scopePrefix): Promise<ScopedMatcher> => ({
        scopePrefix,
        matcher: await loadDirMatcher(scopePrefix),
      })),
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
      const pathForIgnore = candidateIsDir ? `${relativeToScope}${POSIX_SEPARATOR}` : relativeToScope;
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
    async isIgnored(relativePosixPath: string, isDirectory: boolean): Promise<boolean> {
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
        prefix = prefix === "" ? segment : `${prefix}${POSIX_SEPARATOR}${segment}`;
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
