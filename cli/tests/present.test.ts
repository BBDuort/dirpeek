import type {
  GitDiffToolOutput,
  ReadLinesItemOutput,
  SearchToolOutput,
  TreeGitInfo,
  TreeToolOutput,
} from "@dirpeek/shared";
import { describe, expect, it } from "vitest";
import { ONE, ZERO } from "../src/constants.js";
import { presentGitDiff, presentOutline, presentReadLines, presentTree } from "../src/mcp/present.js";
import { presentSearch } from "../src/mcp/presentSearch.js";

const contextLine = 2;
const hitLine = 3;
const laterHit = 8;
const scannedFiles = 4;
const code = 'const path = "src\\\\lib";';
const tree: TreeToolOutput = {
  root: ".", tree: ".\n  a.ts", entryCount: ONE, truncated: false, byteLength: ZERO,
};
const git: TreeGitInfo = {
  isGitRepository: true, branch: "main", head: "abc", detached: false,
  statusEntries: [], excludedStatusEntries: ZERO, diffStat: "", recentCommits: [], truncated: false,
};
const search: SearchToolOutput = {
  matches: [], hitCount: ZERO, scannedFiles, truncated: false, byteLength: ZERO,
};
const read: ReadLinesItemOutput = {
  path: "a.ts", startLine: ONE, endLine: ONE, totalLines: ONE, content: code, truncated: false,
};
const diff: GitDiffToolOutput = {
  isGitRepository: true, staged: false, diff: "", excludedFiles: ZERO, truncated: false, byteLength: ZERO,
};

describe("tree presentation", () => {
  it("leaves plain trees intact and omits empty Git fields", () => {
    expect(presentTree(tree)).toBe(tree.tree);
    expect(presentTree({ ...tree, git })).toBe(".\n  a.ts\n[git]\nbranch=main head=abc");
    expect(presentTree({ ...tree, git: { isGitRepository: false } }))
      .toBe(".\n  a.ts\n[git]\nnot a git repository");
  });

  it("preserves porcelain columns, rename direction, stats and commit subjects", () => {
    expect(presentTree({
      ...tree,
      git: {
        ...git, branch: null, detached: true, excludedStatusEntries: ONE,
        statusEntries: [{ status: "R ", previousPath: "old.ts", path: "a.ts" }],
        diffStat: "a.ts | +1", recentCommits: [{ hash: "abc", subject: 'Fix "a"' }],
      },
    })).toBe([
      tree.tree, "[git]", "head=abc detached excludedStatusEntries=1",
      "R  old.ts -> a.ts", "a.ts | +1", "recent:", 'abc Fix "a"',
    ].join("\n"));
  });

  it("keeps all Git failure flags and one truncation footer", () => {
    expect(presentTree({
      ...tree, truncated: true,
      git: {
        ...git, truncated: true, incomplete: true, statusUnavailable: true,
        diffStatUnavailable: true, recentCommitsUnavailable: true,
      },
    })).toBe([
      tree.tree, "[git]",
      "branch=main head=abc incomplete statusUnavailable diffStatUnavailable recentCommitsUnavailable",
      "[truncated]",
    ].join("\n"));
  });
});

describe("outline presentation", () => {
  const empty = { outline: "", fileCount: ZERO, skippedFiles: ZERO, truncated: false, byteLength: ZERO };

  it("keeps empty results on one line and passes formatted Markdown through", () => {
    expect(presentOutline(empty)).toBe("(no outline symbols found)");
    expect(presentOutline({ ...empty, skippedFiles: ONE })).toBe("(no outline symbols found) [skipped=1]");
    const outline = "=== guide.md [markdown] ===\nL1-8 # Usage";
    const section = { ...empty, outline, fileCount: ONE };
    expect(presentOutline(section)).toBe(outline);
    expect(presentOutline({ ...section, truncated: true, skippedFiles: ONE }))
      .toBe(`${outline}\n[truncated; skipped=1]`);
  });
});

describe("search presentation", () => {
  it("marks context, hits, gaps, clipped lines and file boundaries", () => {
    const hunk = { startLine: laterHit, endLine: laterHit, matchLines: [laterHit], content: code };
    expect(presentSearch({
      ...search, hitCount: hitLine, truncated: true,
      matches: [
        { path: "a.ts", hunks: [
          { startLine: contextLine, endLine: hitLine, matchLines: [hitLine], content: "\nfound" },
          { ...hunk, lineTruncated: true },
        ] },
        { path: "b.ts", hunks: [hunk] },
      ],
    })).toBe([
      "=== a.ts ===", "L2: ", "L3* found", "---", `L8* ${code}`, "[line truncated]",
      "=== b.ts ===", `L8* ${code}`, "[truncated: 3 hits shown; scanned 4 files]",
    ].join("\n"));
  });

  it("summarizes files with singular and plural match counts", () => {
    const files = [
      { path: "a.ts", matchCount: ONE, firstLineNumber: hitLine },
      { path: "b.ts", matchCount: laterHit, firstLineNumber: ONE },
    ];
    expect(presentSearch({ ...search, files, truncated: true }))
      .toBe("a.ts (1 match, first L3)\nb.ts (8 matches, first L1)\n[truncated]");
  });

  it("reports the scan size when either mode is empty", () => {
    expect(presentSearch(search)).toBe("(no matches; scanned 4 files)");
    expect(presentSearch({ ...search, files: [] })).toBe("(no matches; scanned 4 files)");
  });
});

describe("read_lines presentation", () => {
  const batch = { items: [read], remainingItems: ZERO, truncated: false, byteLength: ZERO };

  it("preserves raw content and identifies empty ranges", () => {
    const empty = { ...read, path: "empty", content: "", endLine: ZERO, totalLines: ZERO };
    expect(presentReadLines({ ...batch, items: [read, empty] }))
      .toBe(`=== a.ts [L1-1/1] ===\n${code}\n=== empty [L1-0/0] ===\n(empty)`);
  });

  it("shows symbol and preview hints without duplicating truncation flags", () => {
    const item = {
      ...read, symbol: "A.run", truncated: true, totalLines: laterHit,
      lineTruncated: true, oversizedLines: [ONE], nextStartLine: contextLine,
    };
    const partial = { ...batch, items: [item], truncated: true };
    const expected = `=== a.ts#A.run [L1-1/8 nextStartLine=2 lineTruncated oversized=L1] ===\n${code}`;
    expect(presentReadLines(partial)).toBe(expected);
    expect(presentReadLines({ ...partial, remainingItems: ONE }))
      .toBe(`${expected}\n[truncated; remainingItems=1]`);
    expect(presentReadLines({ ...batch, truncated: true })).toContain("\n[truncated]");
  });
});

describe("git_diff presentation", () => {
  const hash = "0024d69";
  const commitInfo = { hash, date: "2026-12-15", subject: "Update tools" };

  it.each([hash, hash.toUpperCase()])("prints a matching short hash only once for %s", (commit) => {
    expect(presentGitDiff({ ...diff, commit, commitInfo }))
      .toBe(`[commit=${commit} 2026-12-15 Update tools]\n(no changes)`);
  });

  it.each(["HEAD", "v0.6.0", "0024d69a0ebde430d5c2f83a70c97c62d16304b4"])(
    "keeps the short hash alongside %s",
    (commit) => {
      expect(presentGitDiff({ ...diff, commit, commitInfo }))
        .toBe(`[commit=${commit} ${hash} 2026-12-15 Update tools]\n(no changes)`);
    },
  );

  it("distinguishes missing repositories, no changes and untracked files", () => {
    expect(presentGitDiff({ ...diff, isGitRepository: false })).toBe("Workspace is not a Git repository.");
    expect(presentGitDiff({ ...diff, untrackedFiles: [] })).toBe("(no changes)");
    expect(presentGitDiff({ ...diff, untrackedFiles: ["a.ts"] })).toBe("untracked:\na.ts");
    expect(presentGitDiff({ ...diff, diff: code })).toBe(code);
    expect(presentGitDiff({ ...diff, diff: code + "\n", excludedFiles: ONE, untrackedFiles: ["b"] }))
      .toBe(`[excluded=1]\n${code}\nuntracked:\nb`);
  });

  it("reports comparison metadata, changes and truncation", () => {
    const commitInfo = { hash: "abc", subject: 'Fix "a"', date: "2026-10-10" };
    expect(presentGitDiff({ ...diff, commit: "HEAD", commitInfo, diff: code, truncated: true }))
      .toBe(`[commit=HEAD abc 2026-10-10 Fix "a"]\n${code}\n[truncated]`);
    expect(presentGitDiff({ ...diff, statOnly: true, staged: true })).toBe("[staged statOnly]\n(no changes)");
    expect(presentGitDiff({ ...diff, baseRef: "main" })).toBe("[baseRef=main]\n(no changes)");
  });

  it("includes includeUntracked metadata and omits the redundant untracked list", () => {
    expect(presentGitDiff({
      ...diff,
      includeUntracked: true,
      diff: code,
      untrackedFiles: ["new.ts"],
    })).toBe(`[includeUntracked]\n${code}`);
    expect(presentGitDiff({
      ...diff,
      baseRef: "main",
      statOnly: true,
      includeUntracked: true,
      excludedFiles: ONE,
      diff: "new.ts | +1 -0\n1 file changed, 1 insertion(+), 0 deletions(-)",
      untrackedFiles: ["new.ts"],
    })).toBe(
      "[baseRef=main statOnly includeUntracked excluded=1]\nnew.ts | +1 -0\n1 file changed, 1 insertion(+), 0 deletions(-)",
    );
    expect(presentGitDiff({
      ...diff,
      includeUntracked: true,
      untrackedFiles: [],
    })).toBe("[includeUntracked]\n(no changes)");
    expect(presentGitDiff({
      ...diff,
      includeUntracked: false,
      untrackedFiles: ["new.ts"],
    })).toBe("untracked:\nnew.ts");
  });
});
