import fs from "node:fs/promises";
import path from "node:path";
import ignoreModule, { type Ignore } from "ignore";
import { GITIGNORE_FILENAME, ONE, POSIX_SEPARATOR, UTF8_ENCODING, ZERO } from "../constants.js";
import { toPosixRelativePath } from "./pathGuard.js";

const createIgnore = ignoreModule as unknown as () => Ignore;

export interface IgnoreFilter {
  isIgnored(relativePosixPath: string, isDirectory: boolean): Promise<boolean>;
}

interface ScopedMatcher {
  scopePrefix: string;
  matcher: Ignore | null;
}

export function createIgnoreFilter(canonicalRoot: string): IgnoreFilter {
  const dirMatcherCache = new Map<string, Promise<Ignore | null>>();

  async function loadDirMatcher(relativeDir: string): Promise<Ignore | null> {
    const existing = dirMatcherCache.get(relativeDir);
    if (existing !== undefined) {
      return existing;
    }

    const loaderPromise = (async (): Promise<Ignore | null> => {
      const gitignorePath =
        relativeDir === ""
          ? path.join(canonicalRoot, GITIGNORE_FILENAME)
          : path.join(canonicalRoot, relativeDir, GITIGNORE_FILENAME);
      try {
        const content = await fs.readFile(gitignorePath, UTF8_ENCODING);
        const matcher = createIgnore();
        matcher.add(content);
        return matcher;
      } catch (error) {
        const nodeError = error as NodeJS.ErrnoException;
        if (nodeError.code === "ENOENT" || nodeError.code === "ENOTDIR") {
          return null;
        }
        throw error;
      }
    })();

    dirMatcherCache.set(relativeDir, loaderPromise);
    return loaderPromise;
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
