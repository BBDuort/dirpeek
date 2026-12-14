import { ONE, ZERO } from "../constants.js";
import type {
  AllowedDirectoryEntry,
  ResolvedWorkspacePath,
  WorkspaceFence,
} from "../security/workspaceFence.js";
import type { GlobMatcher } from "./glob.js";

interface TreeEntry {
  readonly entry: AllowedDirectoryEntry;
  readonly depth: number;
  readonly childCount: number;
}

export async function* walkTree(
  fence: WorkspaceFence,
  root: ResolvedWorkspacePath,
  maxDepth: number,
  matcher?: GlobMatcher,
): AsyncGenerator<TreeEntry> {
  const visited = new Set<string>([root.canonicalPath]);

  async function* walk(
    entries: readonly AllowedDirectoryEntry[],
    depth: number,
  ): AsyncGenerator<TreeEntry> {
    for (const entry of entries) {
      const current = { entry, depth, childCount: ZERO };
      if (entry.isFile) {
        if (!matcher || matcher.matches(entry.relativePath)) {
          yield current;
        }
        continue;
      }

      const folded = depth === maxDepth;
      if (folded && !matcher) {
        const children = await fence.listAllowedDirectoryEntries(entry.canonicalPath, entry.relativePath);
        yield { entry, depth, childCount: children.length };
        continue;
      }
      if (visited.has(entry.canonicalPath)) {
        if (!matcher) {
          yield current;
        }
        continue;
      }
      visited.add(entry.canonicalPath);
      if (!matcher) {
        yield current;
      }

      const children = await fence.listAllowedDirectoryEntries(entry.canonicalPath, entry.relativePath);
      if (!matcher) {
        yield* walk(children, depth + ONE);
        continue;
      }

      try {
        let pending = true;
        for await (const child of walk(children, depth + ONE)) {
          if (pending) {
            yield { entry, depth, childCount: folded ? children.length : ZERO };
            pending = false;
          }
          if (depth >= maxDepth) {
            break;
          }
          yield child;
        }
      } finally {
        visited.delete(entry.canonicalPath);
      }
    }
  }

  if (maxDepth > ZERO) {
    const entries = await fence.listAllowedDirectoryEntries(root.canonicalPath, root.relativePath);
    yield* walk(entries, ONE);
  }
}
