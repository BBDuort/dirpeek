import { describe, expect, it } from "vitest";
import {
  ALLOWED_TOOL_NAMES,
  DEFAULT_LINE_NUMBERS,
  DEFAULT_OUTLINE_MAX_FILES,
  DEFAULT_RESPONSE_BYTE_BUDGET,
  LINE_TRUNCATION_MARKER,
  MAX_GIT_DIFF_UNTRACKED_FILES,
  MAX_GIT_REF_LENGTH,
  MAX_GLOB_PATTERN_LENGTH,
  MAX_OUTLINE_FILES,
  MAX_OUTLINE_IMPORTS_PER_FILE,
  MAX_OUTLINE_SYMBOLS_PER_FILE,
  MAX_SEARCH_LINE_CHARS,
  MAX_SYMBOL_HINTS,
  MAX_SYMBOL_QUERY_LENGTH,
  MAX_TREE_GIT_DIFF_STAT_BYTES,
  MAX_TREE_GIT_RECENT_COMMITS,
  MAX_TREE_GIT_STATUS_ENTRIES,
  READ_ONLY_TOOL_ANNOTATIONS,
  TOOL_GIT_DIFF,
  TOOL_NAME_WORKSPACES,
  TOOL_OUTLINE,
  TOOL_READ_LINES,
  TOOL_SEARCH,
  TOOL_TREE,
  type GitDiffToolInput,
  type GitDiffToolOutput,
  type McpToolDefinition,
  type OutlineLanguage,
  type OutlineSymbol,
  type OutlineToolInput,
  type OutlineToolOutput,
  type ReadLinesItemOutput,
  type ReadLinesToolInput,
  type SearchToolInput,
  type SearchToolOutput,
  type TreeGitInfo,
  type TreeToolInput,
  type TreeToolOutput,
} from "../src/index.js";

const ZERO = 0;
const ONE = 1;
const EXPECTED_TOOL_COUNT = 6;
const EXPECTED_RECENT_COMMITS_CAP = 5;
const SAMPLE_ENTRY_COUNT = 2;
const SAMPLE_BYTE_LENGTH = 128;
const SAMPLE_LINE_NUMBER = 10;
const SAMPLE_MATCH_COUNT = 3;

describe("tool contracts", () => {
  it("provides frozen read-only annotations for MCP tool definitions", () => {
    expect(Object.isFrozen(READ_ONLY_TOOL_ANNOTATIONS)).toBe(true);
    expect(READ_ONLY_TOOL_ANNOTATIONS).toStrictEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    const tool: McpToolDefinition = {
      name: TOOL_TREE,
      description: "List the folder tree",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    };
    expect(tool.annotations).toBe(READ_ONLY_TOOL_ANNOTATIONS);
  });

  it("preserves the exact six strictly read-only MCP tool names and positive metadata caps", () => {
    expect(ALLOWED_TOOL_NAMES).toHaveLength(EXPECTED_TOOL_COUNT);
    expect(ALLOWED_TOOL_NAMES).toEqual([
      TOOL_TREE,
      TOOL_SEARCH,
      TOOL_READ_LINES,
      TOOL_GIT_DIFF,
      TOOL_OUTLINE,
      TOOL_NAME_WORKSPACES,
    ]);
    expect(MAX_TREE_GIT_RECENT_COMMITS).toBe(EXPECTED_RECENT_COMMITS_CAP);
    expect(MAX_TREE_GIT_STATUS_ENTRIES).toBeGreaterThan(ZERO);
    expect(MAX_TREE_GIT_DIFF_STAT_BYTES).toBeGreaterThan(ZERO);
    expect(MAX_TREE_GIT_DIFF_STAT_BYTES).toBeLessThan(DEFAULT_RESPONSE_BYTE_BUDGET);
    expect(MAX_GIT_DIFF_UNTRACKED_FILES).toBeGreaterThan(ZERO);
    expect(MAX_GIT_REF_LENGTH).toBeGreaterThan(ZERO);
    expect(MAX_SYMBOL_QUERY_LENGTH).toBeGreaterThan(ZERO);
    expect(MAX_SYMBOL_HINTS).toBeGreaterThan(ZERO);
    expect(DEFAULT_LINE_NUMBERS).toBe(true);
    expect(DEFAULT_OUTLINE_MAX_FILES).toBeGreaterThan(ZERO);
    expect(MAX_OUTLINE_FILES).toBeGreaterThanOrEqual(DEFAULT_OUTLINE_MAX_FILES);
    expect(MAX_OUTLINE_IMPORTS_PER_FILE).toBeGreaterThan(ZERO);
    expect(MAX_OUTLINE_SYMBOLS_PER_FILE).toBeGreaterThan(ZERO);
    expect(MAX_GLOB_PATTERN_LENGTH).toBeGreaterThan(ZERO);
    expect(MAX_SEARCH_LINE_CHARS).toBeGreaterThan(ZERO);
    expect(LINE_TRUNCATION_MARKER.length).toBeGreaterThan(ZERO);
  });

  it("accepts Markdown sections as outline symbols and read selectors", () => {
    const language: OutlineLanguage = "markdown";
    const section: OutlineSymbol = {
      kind: "section", name: "Usage", parent: "CLI", signature: "## Usage",
      line: ONE, endLine: SAMPLE_LINE_NUMBER,
    };
    const read: ReadLinesToolInput = {
      items: [{ path: `guide.${language}`, symbol: `${section.parent}.${section.name}` }],
    };
    expect(read.items[ZERO]).toEqual({ path: "guide.markdown", symbol: "CLI.Usage" });
  });

  it("supports symbol reads and compact commit metadata", () => {
    const read: ReadLinesToolInput = {
      items: [{ path: "app.ts", symbol: "run" }],
      lineNumbers: false,
    };
    const item: ReadLinesItemOutput = {
      path: "app.ts", symbol: "run", startLine: ONE, endLine: ONE, totalLines: ONE,
      content: "function run() {}", truncated: false,
    };
    expect(item.symbol).toBe(read.items[ZERO]?.symbol);

    const diff: GitDiffToolInput = { commit: "HEAD" };
    const result: GitDiffToolOutput = {
      isGitRepository: true, staged: false, commit: "HEAD",
      commitInfo: { hash: "abc1234", date: "2026-01-01T00:00:00Z", subject: "Initial commit" },
      diff: "", byteLength: ZERO, truncated: false, excludedFiles: ZERO,
    };
    expect(result.commit).toBe(diff.commit);
    expect(result.commitInfo?.subject).toBe("Initial commit");
  });

  it("supports backward-compatible optional tree and git_diff contract fields", () => {
    const treeInput: TreeToolInput = {
      subpath: "src",
      glob: "*.ts",
      includeStats: true,
      includeGit: true,
    };
    const nonGitInfo: TreeGitInfo = { isGitRepository: false };
    const repoGitInfo: TreeGitInfo = {
      isGitRepository: true,
      branch: "main",
      head: "abc1234",
      detached: false,
      statusEntries: [{ status: "??", path: "src/new.ts" }],
      diffStat: "src/app.ts | +2 -1",
      recentCommits: [{ hash: "abc1234", subject: "initial commit" }],
      excludedStatusEntries: ZERO,
      truncated: false,
    };
    const treeOutput: TreeToolOutput = {
      root: ".",
      tree: ".\n  src/",
      entryCount: SAMPLE_ENTRY_COUNT,
      truncated: false,
      byteLength: SAMPLE_BYTE_LENGTH,
      git: repoGitInfo,
    };

    expect(treeInput.glob).toBe("*.ts");
    expect(treeInput.includeStats).toBe(true);
    expect(treeInput.includeGit).toBe(true);
    expect(nonGitInfo.isGitRepository).toBe(false);
    expect(treeOutput.git?.isGitRepository).toBe(true);

    const diffInput: GitDiffToolInput = {
      baseRef: "HEAD~1",
      statOnly: true,
      includeUntracked: true,
      paths: ["src/app.ts"],
    };
    const diffOutput: GitDiffToolOutput = {
      isGitRepository: true,
      staged: false,
      baseRef: "HEAD~1",
      statOnly: true,
      includeUntracked: true,
      diff: "src/app.ts | +1 -0",
      truncated: false,
      byteLength: SAMPLE_BYTE_LENGTH,
      excludedFiles: ZERO,
      untrackedFiles: ["src/new.ts"],
    };

    expect(diffInput.baseRef).toBe("HEAD~1");
    expect(diffInput.statOnly).toBe(true);
    expect(diffInput.includeUntracked).toBe(true);
    expect(diffOutput.includeUntracked).toBe(true);
    expect(diffOutput.untrackedFiles).toEqual(["src/new.ts"]);

    const searchInput: SearchToolInput = {
      pattern: "export",
      ignoreCase: true,
      glob: "src/**/*.ts",
      filesOnly: true,
    };
    const searchOutput: SearchToolOutput = {
      matches: [],
      files: [
        {
          path: "src/app.ts",
          matchCount: SAMPLE_MATCH_COUNT,
          firstLineNumber: SAMPLE_LINE_NUMBER,
        },
      ],
      hitCount: SAMPLE_MATCH_COUNT,
      scannedFiles: ONE,
      truncated: false,
      byteLength: SAMPLE_BYTE_LENGTH,
    };
    expect(searchInput.ignoreCase).toBe(true);
    expect(searchInput.glob).toBe("src/**/*.ts");
    expect(searchInput.filesOnly).toBe(true);
    expect(searchOutput.matches).toEqual([]);
    expect(searchOutput.files?.[ZERO]?.matchCount).toBe(SAMPLE_MATCH_COUNT);

    const groupedSearchOutput: SearchToolOutput = {
      matches: [
        {
          path: "src/app.ts",
          hunks: [
            {
              startLine: ONE,
              endLine: SAMPLE_LINE_NUMBER,
              matchLines: [ONE, SAMPLE_LINE_NUMBER],
              content: "export const a = 1;",
              lineTruncated: true,
            },
          ],
        },
      ],
      hitCount: SAMPLE_ENTRY_COUNT,
      scannedFiles: ONE,
      truncated: false,
      byteLength: SAMPLE_BYTE_LENGTH,
    };
    expect(groupedSearchOutput.matches[ZERO]?.hunks[ZERO]?.lineTruncated).toBe(true);

    const incompleteGitInfo: TreeGitInfo = {
      isGitRepository: true,
      branch: "main",
      head: "abc1234",
      detached: false,
      statusEntries: [],
      diffStat: "",
      recentCommits: [],
      excludedStatusEntries: ZERO,
      truncated: true,
      incomplete: true,
      statusUnavailable: true,
      diffStatUnavailable: true,
      recentCommitsUnavailable: true,
    };
    expect(incompleteGitInfo.incomplete).toBe(true);

    const clippedReadItem: ReadLinesItemOutput = {
      path: "minified.js",
      startLine: ONE,
      endLine: ONE,
      totalLines: SAMPLE_ENTRY_COUNT,
      content: `preview${LINE_TRUNCATION_MARKER}`,
      truncated: true,
      lineTruncated: true,
      oversizedLines: [ONE],
      nextStartLine: SAMPLE_ENTRY_COUNT,
    };
    expect(clippedReadItem.lineTruncated).toBe(true);
    expect(clippedReadItem.oversizedLines).toEqual([ONE]);

    const outlineInput: OutlineToolInput = {
      subpath: "src",
      glob: "*.ts",
      maxFiles: DEFAULT_OUTLINE_MAX_FILES,
      includeImports: true,
    };
    const outlineOutput: OutlineToolOutput = {
      outline: "=== src/app.ts [typescript] ===\nL1 export function run(): void",
      fileCount: ONE,
      skippedFiles: ZERO,
      truncated: false,
      byteLength: SAMPLE_BYTE_LENGTH,
    };
    expect(outlineInput.includeImports).toBe(true);
    expect(outlineInput.glob).toBe("*.ts");
    expect(outlineOutput.fileCount).toBe(ONE);
  });
});
