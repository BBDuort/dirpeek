import fs from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_READ_LINES_LIMIT,
  DEFAULT_RESPONSE_BYTE_BUDGET,
  DEFAULT_SEARCH_CONTEXT_LINES,
  DEFAULT_SEARCH_MAX_HITS,
  JSON_RPC_VERSION,
  LINE_TRUNCATION_MARKER,
  MAX_SEARCH_CONTEXT_LINES,
  MAX_SEARCH_LINE_CHARS,
  MAX_SEARCH_PATTERN_LENGTH,
  MAX_TREE_GIT_RECENT_COMMITS,
  MCP_METHOD_TOOLS_CALL,
  TOOL_OUTLINE,
  TOOL_SEARCH,
  TOOL_TREE,
} from "@dirpeek/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ERROR_MESSAGE_SEARCH_REGEX_TIMEOUT,
  GIT_CONFIG_DISABLE_FSMONITOR,
  GIT_ENV_DISABLED_VALUE,
  GIT_ENV_OPTIONAL_LOCKS,
  GIT_ENV_TERMINAL_PROMPT,
  GIT_FLAG_CONFIG,
  GIT_FLAG_NO_OPTIONAL_LOCKS,
  ONE,
  UTF8_DECODER_LABEL,
  ZERO,
} from "../src/constants.js";
import { InvalidParamsError, SecurityFenceError, ToolExecutionError } from "../src/errors.js";
import { extractAuditMetadata } from "../src/relay/audit.js";
import { createWorkspaceFence } from "../src/security/workspaceFence.js";
import { executeGitDiffTool } from "../src/tools/gitDiff.js";
import { buildReadOnlyGitInvocation, runGitCommand } from "../src/tools/gitRunner.js";
import { executeReadLinesTool } from "../src/tools/readLines.js";
import { executeSearchTool } from "../src/tools/search.js";
import { executeTreeTool } from "../src/tools/tree.js";
import {
  createDirEscapeLink,
  createTempWorkspace,
  initGitRepo,
  runGit,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const workspaces: TempWorkspace[] = [];
const TWO = 2;
const THREE = 3;
const FOUR = 4;
const FIVE = 5;
const GIT_TEST_TIMEOUT_MS = 15000;
const REDOS_INPUT_REPEATS = 32;
const REDOS_REGEX_TIMEOUT_MS = 120;
const EVENT_LOOP_TICK_INTERVAL_MS = 15;
const PNG_HEADER_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const OVERSIZED_LINE_CHARS = 70000;
const OVERSIZED_DEEP_OFFSET_CHARS = 40000;
const SEARCH_DEDUP_MATCH_COUNT = 50;
const SEARCH_DEDUP_COMPACT_MAX_BYTES = 6000;
const BUDGET_FILL_CONTEXT_LINE_CHARS = 480;
const BUDGET_FILL_BLOCK_COUNT = 22;
const BUDGET_FILL_SEPARATOR_LINES = 8;
const EMOJI_CHUNK = "🚀";
const EMOJI_REPEAT_COUNT = 18000;

afterEach(async () => {
  while (workspaces.length > 0) {
    const ws = workspaces.pop();
    if (ws !== undefined) {
      await ws.cleanup();
    }
  }
});

async function makeWorkspace(): Promise<TempWorkspace> {
  const ws = await createTempWorkspace("dirpeek-tools-");
  workspaces.push(ws);
  return ws;
}

describe("bounded read-only tools", () => {
  it("tree charges only matching files and ancestors against the entry budget", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, "aaa/empty/note.txt", "");
    await writeWorkspaceFile(ws.root, "aaa/other.ts", "");
    await writeWorkspaceFile(ws.root, "src/a/note.txt", "");
    await writeWorkspaceFile(ws.root, "src/lib/index.tsx", "");
    await writeWorkspaceFile(ws.root, "src/lib/readme.md", "");
    await writeWorkspaceFile(ws.root, "src/z/skip.js", "");
    const fence = await createWorkspaceFence(ws.root);
    const glob = "src/**/*.{ts,tsx}";
    const result = await executeTreeTool(fence, { glob, maxEntries: THREE });
    expect(result.tree).toBe(".\n  src/\n    lib/\n      index.tsx");
    expect(result.entryCount).toBe(THREE);
    expect(result.truncated).toBe(false);
    const folded = await executeTreeTool(fence, { glob, depth: ONE });
    expect(folded.tree).toBe(".\n  src/ (3 items)");
    const none = await executeTreeTool(fence, { glob: "*.rs", maxEntries: ONE });
    expect(none).toMatchObject({ tree: ".", entryCount: ZERO, truncated: false });
    await expect(executeTreeTool(fence, { glob: "*.{" })).rejects.toBeInstanceOf(InvalidParamsError);
  });

  it("tree counts only direct allowed children at the depth limit", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, ".gitignore", "ignored.ts\n");
    await writeWorkspaceFile(ws.root, "src/empty/.env", "");
    await writeWorkspaceFile(ws.root, "src/one/ignored.ts", "");
    await writeWorkspaceFile(ws.root, "src/one/file.ts", "");
    await writeWorkspaceFile(ws.root, "src/two/a/nested.ts", "");
    await writeWorkspaceFile(ws.root, "src/two/b.txt", "");
    await writeWorkspaceFile(ws.root, "src/two/.env.local", "");
    await createDirEscapeLink(ws.outsideRoot, path.join(ws.root, "src/two/escape"));
    const fence = await createWorkspaceFence(ws.root);
    const result = await executeTreeTool(fence, { subpath: "src", depth: ONE });
    expect(result.tree).toBe("src\n  empty/\n  one/ (1 item)\n  two/ (2 items)");
    expect(result.entryCount).toBe(THREE);
    expect(result.truncated).toBe(false);
  });

  it("tree globs handle directory aliases and stop ancestor cycles", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, "src/lib/index.ts", "");
    await createDirEscapeLink(path.join(ws.root, "src"), path.join(ws.root, "alias"));
    await createDirEscapeLink(ws.root, path.join(ws.root, "src/loop"));
    const fence = await createWorkspaceFence(ws.root);
    const result = await executeTreeTool(fence, { glob: "src/**/*.ts" });
    expect(result.tree).toBe(".\n  src/\n    lib/\n      index.ts");
    expect(result.truncated).toBe(false);
  });

  it("tree enforces depth cap, entry cap, and excludes secrets and ignored directories", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, ".gitignore", "ignored-dir/\n");
    await writeWorkspaceFile(ws.root, ".env", "SECRET=1\n");
    await writeWorkspaceFile(ws.root, "node_modules/dep/index.js", "export {};\n");
    await writeWorkspaceFile(ws.root, "ignored-dir/file.txt", "skip\n");
    await writeWorkspaceFile(ws.root, "a/b/c/deep.txt", "deep\n");
    await writeWorkspaceFile(ws.root, "a/one.txt", "1\n");
    await writeWorkspaceFile(ws.root, "a/two.txt", "2\n");
    await writeWorkspaceFile(ws.root, "z.txt", "z\n");

    const fence = await createWorkspaceFence(ws.root);

    const depthBounded = await executeTreeTool(fence, { depth: 2 });
    expect(depthBounded.tree).not.toContain(".env");
    expect(depthBounded.tree).not.toContain("node_modules");
    expect(depthBounded.tree).not.toContain("ignored-dir");
    expect(depthBounded.tree).toContain("a/");
    expect(depthBounded.tree).toContain("b/");
    expect(depthBounded.tree).not.toContain("deep.txt");
    expect(depthBounded.truncated).toBe(false);

    const entryBounded = await executeTreeTool(fence, { depth: 4, maxEntries: 3 });
    expect(entryBounded.entryCount).toBe(3);
    expect(entryBounded.truncated).toBe(true);
  });

  it("search supports literal and regex modes, context lines, maxHits cap, invalid regex handling, and excludes secrets", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, ".env", "NEEDLE=from-secret\n");
    await writeWorkspaceFile(
      ws.root,
      "src/alpha.ts",
      [
        "const before = 0;",
        "export const NEEDLE_ONE = 1;",
        "const after = 2;",
        "export const NEEDLE_TWO = 3;",
        "const tail = 4;",
      ].join("\n"),
    );
    await writeWorkspaceFile(
      ws.root,
      "src/beta.ts",
      ["const x = 1;", "export const NEEDLE_THREE = 9;"].join("\n"),
    );
    await writeWorkspaceFile(ws.root, "src/bin.dat", Buffer.from([1, 0, 2, 3, 4]));

    const fence = await createWorkspaceFence(ws.root);

    const literalResult = await executeSearchTool(fence, {
      pattern: "NEEDLE_",
      mode: "literal",
      contextLines: ONE,
    });
    expect(literalResult.hitCount).toBe(THREE);
    expect(literalResult.truncated).toBe(false);
    expect(literalResult.matches.some((entry) => entry.path === ".env")).toBe(false);
    expect(literalResult.matches.length).toBe(TWO);

    const alphaFile = literalResult.matches[ZERO];
    expect(alphaFile?.path).toBe("src/alpha.ts");
    expect(alphaFile?.hunks.length).toBe(ONE);
    expect(alphaFile?.hunks[ZERO]).toEqual({
      startLine: ONE,
      endLine: FIVE,
      matchLines: [TWO, FOUR],
      content: [
        "const before = 0;",
        "export const NEEDLE_ONE = 1;",
        "const after = 2;",
        "export const NEEDLE_TWO = 3;",
        "const tail = 4;",
      ].join("\n"),
    });

    const betaFile = literalResult.matches[ONE];
    expect(betaFile?.path).toBe("src/beta.ts");
    expect(betaFile?.hunks[ZERO]?.matchLines).toEqual([TWO]);

    const regexCapped = await executeSearchTool(fence, {
      pattern: "^export\\s+const\\s+NEEDLE_\\w+",
      mode: "regex",
      maxHits: 2,
      contextLines: 0,
    });
    expect(regexCapped.hitCount).toBe(2);
    expect(regexCapped.truncated).toBe(true);

    await expect(
      executeSearchTool(fence, {
        pattern: "[unclosed",
        mode: "regex",
      }),
    ).rejects.toBeInstanceOf(ToolExecutionError);
  });

  it("read_lines supports batched 1-based slicing, rejects >8 items, enforces byte budget with complete lines and nextStartLine, and blocks secrets/binaries", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(
      ws.root,
      "a.txt",
      ["line1", "line2", "line3", "line4", "line5"].join("\n"),
    );
    await writeWorkspaceFile(ws.root, "b.txt", ["alpha", "beta", "gamma"].join("\n"));
    await writeWorkspaceFile(ws.root, ".env", "TOKEN=123\n");
    await writeWorkspaceFile(ws.root, "raw.bin", Buffer.from([65, 66, 0, 67]));

    const longLine = "x".repeat(250);
    const largeFileLines: string[] = [];
    for (let index = 1; index <= 350; index += 1) {
      largeFileLines.push(`L${String(index).padStart(3, "0")}:${longLine}`);
    }
    await writeWorkspaceFile(ws.root, "large.txt", largeFileLines.join("\n"));

    const fence = await createWorkspaceFence(ws.root);

    const batchResult = await executeReadLinesTool(fence, {
      items: [
        { path: "a.txt", startLine: 2, endLine: 4 },
        { path: "b.txt", startLine: 1, endLine: 2 },
      ],
    });
    expect(batchResult.truncated).toBe(false);
    expect(batchResult.remainingItems).toBe(0);
    expect(batchResult.items[ZERO]?.content).toBe("L2: line2\nL3: line3\nL4: line4");
    expect(batchResult.items[0]?.totalLines).toBe(5);
    expect(batchResult.items[ONE]?.content).toBe("L1: alpha\nL2: beta");

    const tooManyItems = Array.from({ length: 9 }, () => ({ path: "a.txt" }));
    await expect(executeReadLinesTool(fence, { items: tooManyItems })).rejects.toBeInstanceOf(
      InvalidParamsError,
    );

    await expect(
      executeReadLinesTool(fence, { items: [{ path: ".env" }] }),
    ).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "SECRET_DENIED",
    });

    await expect(
      executeReadLinesTool(fence, { items: [{ path: "raw.bin" }] }),
    ).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "BINARY_FILE",
    });

    const cappedResult = await executeReadLinesTool(fence, {
      items: [
        { path: "large.txt", startLine: 1, endLine: 350 },
        { path: "b.txt", startLine: 1, endLine: 3 },
      ],
    });
    expect(cappedResult.truncated).toBe(true);
    expect(cappedResult.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
    expect(cappedResult.remainingItems).toBe(1);

    const firstOut = cappedResult.items[0];
    expect(firstOut?.truncated).toBe(true);
    expect(firstOut?.nextStartLine).toBeDefined();
    expect(firstOut?.nextStartLine).toBe((firstOut?.endLine ?? 0) + 1);
    const emittedLines = firstOut?.content.split("\n") ?? [];
    expect(emittedLines.length).toBe((firstOut?.endLine ?? 0) - (firstOut?.startLine ?? 1) + 1);
    for (const [index, line] of emittedLines.entries()) {
      expect(line).toBe(`L${index + ONE}: ${largeFileLines[index]}`);
    }

    const continuation = await executeReadLinesTool(fence, {
      items: [{ path: "large.txt", startLine: firstOut?.nextStartLine, endLine: 350 }],
    });
    const secondOut = continuation.items[0];
    expect(secondOut?.startLine).toBe(firstOut?.nextStartLine);
    expect(secondOut?.content.startsWith(`L${firstOut?.nextStartLine}: L`)).toBe(true);
  });

  it("read_lines reports truncation when endLine is omitted on files exceeding DEFAULT_READ_LINES_LIMIT", async () => {
    const ws = await makeWorkspace();
    const lines250 = Array.from({ length: 250 }, (_, index) => `line-${index + 1}`);
    const lines200 = Array.from(
      { length: DEFAULT_READ_LINES_LIMIT },
      (_, index) => `line-${index + 1}`,
    );
    await writeWorkspaceFile(ws.root, "lines.txt", lines250.join("\n"));
    await writeWorkspaceFile(ws.root, "exact.txt", lines200.join("\n"));

    const fence = await createWorkspaceFence(ws.root);

    const omittedEnd = await executeReadLinesTool(fence, {
      items: [{ path: "lines.txt" }],
    });
    expect(omittedEnd.truncated).toBe(true);
    expect(omittedEnd.items[0]?.endLine).toBe(DEFAULT_READ_LINES_LIMIT);
    expect(omittedEnd.items[0]?.truncated).toBe(true);
    expect(omittedEnd.items[0]?.nextStartLine).toBe(DEFAULT_READ_LINES_LIMIT + 1);

    const explicitRange = await executeReadLinesTool(fence, {
      items: [{ path: "lines.txt", startLine: 1, endLine: 10 }],
    });
    expect(explicitRange.truncated).toBe(false);
    expect(explicitRange.items[0]?.endLine).toBe(10);
    expect(explicitRange.items[0]?.truncated).toBe(false);
    expect(explicitRange.items[0]?.nextStartLine).toBeUndefined();

    const exactLimit = await executeReadLinesTool(fence, {
      items: [{ path: "exact.txt" }],
    });
    expect(exactLimit.truncated).toBe(false);
    expect(exactLimit.items[0]?.endLine).toBe(DEFAULT_READ_LINES_LIMIT);
    expect(exactLimit.items[0]?.truncated).toBe(false);
    expect(exactLimit.items[0]?.nextStartLine).toBeUndefined();
  });

  it("git_diff inspects unstaged and staged diffs, scrubs secrets, enforces byte cap, and handles non-git folders", async () => {
    const nonGitWs = await makeWorkspace();
    await writeWorkspaceFile(nonGitWs.root, "readme.txt", "plain folder\n");
    const nonGitFence = await createWorkspaceFence(nonGitWs.root);

    const nonGitResult = await executeGitDiffTool(nonGitFence, {});
    expect(nonGitResult.isGitRepository).toBe(false);
    expect(nonGitResult.diff).toBe("");
    expect(nonGitResult.truncated).toBe(false);

    const gitWs = await makeWorkspace();
    await initGitRepo(gitWs.root);
    await writeWorkspaceFile(gitWs.root, "app.ts", "export const version = 1;\n");
    await writeWorkspaceFile(gitWs.root, "big.txt", "line\n".repeat(40));
    await runGit(gitWs.root, ["add", "app.ts", "big.txt"]);
    await runGit(gitWs.root, ["commit", "-m", "initial"]);

    await writeWorkspaceFile(gitWs.root, "app.ts", "export const version = 2;\n");
    const fence = await createWorkspaceFence(gitWs.root);

    const unstagedDiff = await executeGitDiffTool(fence, { staged: false });
    expect(unstagedDiff.isGitRepository).toBe(true);
    expect(unstagedDiff.staged).toBe(false);
    expect(unstagedDiff.diff).toContain("+export const version = 2;");

    await writeWorkspaceFile(gitWs.root, ".env", "SUPER_SECRET=should_never_leak\n");
    await writeWorkspaceFile(gitWs.root, "credentials.json", "{\"secret\":\"leak\"}\n");
    await runGit(gitWs.root, ["add", "-f", ".env", "credentials.json", "app.ts"]);

    const stagedDiff = await executeGitDiffTool(fence, { staged: true });
    expect(stagedDiff.isGitRepository).toBe(true);
    expect(stagedDiff.staged).toBe(true);
    expect(stagedDiff.diff).toContain("+export const version = 2;");
    expect(stagedDiff.diff).not.toContain("SUPER_SECRET");
    expect(stagedDiff.diff).not.toContain("credentials.json");
    expect(stagedDiff.excludedFiles).toBe(2);

    const updatedBig = Array.from({ length: 40 }, (_, i) => `updated-line-${i + 1}`).join("\n") + "\n";
    await writeWorkspaceFile(gitWs.root, "big.txt", updatedBig);
    const cappedDiff = await executeGitDiffTool(fence, { staged: false, maxBytes: 220 });
    expect(cappedDiff.truncated).toBe(true);
    expect(cappedDiff.byteLength).toBeLessThanOrEqual(220);

    await expect(
      executeGitDiffTool(fence, { paths: [".env"] }),
    ).rejects.toBeInstanceOf(SecurityFenceError);
  }, GIT_TEST_TIMEOUT_MS);

  it("tree includeStats annotates text files, omits line counts on binary files, and respects byte budgets", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, "src/one.ts", "const a = 1;\n");
    await writeWorkspaceFile(ws.root, "src/multi.ts", "line1\nline2\nline3\n");
    await writeWorkspaceFile(ws.root, "src/bare.txt", "bare");
    await writeWorkspaceFile(ws.root, "src/win.txt", "a\r\n\r\nb\r\n");
    await writeWorkspaceFile(ws.root, "src/single.txt", "\n");
    await writeWorkspaceFile(ws.root, "src/empty.txt", "");
    await writeWorkspaceFile(ws.root, "assets/icon.png", Buffer.from([137, 80, 78, 71, 0, 1]));
    await writeWorkspaceFile(ws.root, "src/sniffed-bin.txt", Buffer.from([65, 66, 0, 67, 68]));

    const fence = await createWorkspaceFence(ws.root);

    const defaultTree = await executeTreeTool(fence, {});
    expect(defaultTree.git).toBeUndefined();
    expect(defaultTree.tree).toContain("  one.ts");
    expect(defaultTree.tree).not.toContain("1 line");
    expect(defaultTree.tree).not.toContain("B)");

    const statsTree = await executeTreeTool(fence, { includeStats: true });
    expect(statsTree.git).toBeUndefined();
    expect(statsTree.tree).toContain("one.ts (1 line, 13B)");
    expect(statsTree.tree).toContain("multi.ts (3 lines, 18B)");
    expect(statsTree.tree).toContain("bare.txt (1 line, 4B)");
    expect(statsTree.tree).toContain("win.txt (3 lines, 8B)");
    expect(statsTree.tree).toContain("single.txt (1 line, 1B)");
    expect(statsTree.tree).toContain("empty.txt (0 lines, 0B)");
    expect(statsTree.tree).toContain("icon.png (6B)");
    expect(statsTree.tree).not.toContain("icon.png (0 lines");
    expect(statsTree.tree).toContain("sniffed-bin.txt (5B)");
    expect(statsTree.tree).not.toContain("sniffed-bin.txt (1 line");
    expect(statsTree.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
  });

  it("tree includeGit handles non-git folders, unborn repos, commits, detached HEAD, and strictly fences secrets and ignored files", async () => {
    const nonGitWs = await makeWorkspace();
    await writeWorkspaceFile(nonGitWs.root, "notes.txt", "hello\n");
    const nonGitFence = await createWorkspaceFence(nonGitWs.root);

    const nonGitTree = await executeTreeTool(nonGitFence, { includeGit: true });
    expect(nonGitTree.git).toEqual({ isGitRepository: false });
    expect(nonGitTree.tree).toContain("notes.txt");

    const unbornWs = await makeWorkspace();
    await initGitRepo(unbornWs.root);
    await writeWorkspaceFile(unbornWs.root, "draft.ts", "export const draft = 1;\n");
    const unbornFence = await createWorkspaceFence(unbornWs.root);

    const unbornTree = await executeTreeTool(unbornFence, { includeGit: true });
    expect(unbornTree.git?.isGitRepository).toBe(true);
    if (unbornTree.git?.isGitRepository) {
      expect(unbornTree.git.head).toBeNull();
      expect(unbornTree.git.detached).toBe(false);
      expect(unbornTree.git.recentCommits).toEqual([]);
      expect(unbornTree.git.statusEntries).toEqual([
        { status: "??", path: "draft.ts" },
      ]);
    }

    const gitWs = await makeWorkspace();
    await initGitRepo(gitWs.root);
    await writeWorkspaceFile(gitWs.root, ".gitignore", "ignored.log\n");
    await writeWorkspaceFile(gitWs.root, "src/app.ts", "export const step = 0;\n");
    await runGit(gitWs.root, ["add", ".gitignore", "src/app.ts"]);
    await runGit(gitWs.root, ["commit", "-m", "commit 0"]);

    for (let commitNum = 1; commitNum <= MAX_TREE_GIT_RECENT_COMMITS + 2; commitNum += 1) {
      await writeWorkspaceFile(
        gitWs.root,
        "src/app.ts",
        `export const step = ${commitNum};\n`,
      );
      await runGit(gitWs.root, ["add", "src/app.ts"]);
      await runGit(gitWs.root, ["commit", "-m", `commit ${commitNum}`]);
    }

    await writeWorkspaceFile(gitWs.root, "src/app.ts", "export const step = 99;\n");
    await writeWorkspaceFile(gitWs.root, "src/newFile.ts", "export const fresh = true;\n");
    await writeWorkspaceFile(gitWs.root, ".env", "API_KEY=super-secret\n");
    await writeWorkspaceFile(gitWs.root, "private.key", "PRIVATE KEY DATA\n");
    await writeWorkspaceFile(gitWs.root, "ignored.log", "ignored log content\n");
    await runGit(gitWs.root, ["add", "-f", "ignored.log"]);

    const gitFence = await createWorkspaceFence(gitWs.root);
    const gitTree = await executeTreeTool(gitFence, {
      includeGit: true,
      includeStats: true,
    });
    expect(gitTree.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
    expect(Buffer.byteLength(JSON.stringify(gitTree), "utf8")).toBeLessThanOrEqual(
      DEFAULT_RESPONSE_BYTE_BUDGET,
    );

    const serialized = JSON.stringify(gitTree);
    expect(serialized).not.toContain(".env");
    expect(serialized).not.toContain("private.key");
    expect(serialized).not.toContain("ignored.log");
    expect(serialized).not.toContain("API_KEY");

    expect(gitTree.git?.isGitRepository).toBe(true);
    if (gitTree.git?.isGitRepository) {
      expect(gitTree.git.branch).not.toBeNull();
      expect(gitTree.git.head).not.toBeNull();
      expect(gitTree.git.detached).toBe(false);
      expect(gitTree.git.recentCommits.length).toBe(MAX_TREE_GIT_RECENT_COMMITS);
      expect(gitTree.git.recentCommits[0]?.subject).toBe(
        `commit ${MAX_TREE_GIT_RECENT_COMMITS + 2}`,
      );
      expect(
        gitTree.git.statusEntries.some(
          (entry) => entry.path === "src/app.ts" && entry.status.includes("M"),
        ),
      ).toBe(true);
      expect(
        gitTree.git.statusEntries.some(
          (entry) => entry.path === "src/newFile.ts" && entry.status === "??",
        ),
      ).toBe(true);
      expect(gitTree.git.excludedStatusEntries).toBeGreaterThanOrEqual(3);
      expect(gitTree.git.diffStat).toContain("src/app.ts");
      expect(gitTree.git.diffStat).toContain("1 file changed");
    }

    const headCommit = (await runGit(gitWs.root, ["rev-parse", "HEAD"])).trim();
    await runGit(gitWs.root, ["checkout", "--detach", headCommit]);
    const detachedTree = await executeTreeTool(gitFence, { includeGit: true });
    expect(detachedTree.git?.isGitRepository).toBe(true);
    if (detachedTree.git?.isGitRepository) {
      expect(detachedTree.git.branch).toBeNull();
      expect(detachedTree.git.detached).toBe(true);
      expect(detachedTree.git.head).not.toBeNull();
    }
  }, GIT_TEST_TIMEOUT_MS);

  it("git_diff supports historical baseRef, statOnly, option-injection rejection, and fenced untrackedFiles", async () => {
    const gitWs = await makeWorkspace();
    await initGitRepo(gitWs.root);
    await writeWorkspaceFile(gitWs.root, ".gitignore", "secret-ignored.txt\n");
    await writeWorkspaceFile(gitWs.root, "src/core.ts", "export const v = 1;\n");
    await runGit(gitWs.root, ["add", ".gitignore", "src/core.ts"]);
    await runGit(gitWs.root, ["commit", "-m", "v1"]);
    await runGit(gitWs.root, ["tag", "v0.1.0"]);

    await writeWorkspaceFile(gitWs.root, "src/core.ts", "export const v = 2;\nexport const extra = 3;\n");
    await writeWorkspaceFile(gitWs.root, ".env", "HISTORICAL_SECRET=do-not-leak\n");
    await writeWorkspaceFile(gitWs.root, "secret-ignored.txt", "ignored tracked change\n");
    await writeWorkspaceFile(gitWs.root, "logo.png", Buffer.from([137, 80, 78, 71, 0, 2]));
    await runGit(gitWs.root, ["add", "-f", "src/core.ts", ".env", "secret-ignored.txt", "logo.png"]);
    await runGit(gitWs.root, ["commit", "-m", "v2"]);

    const fence = await createWorkspaceFence(gitWs.root);

    const histDiff = await executeGitDiffTool(fence, { baseRef: "HEAD~1" });
    expect(histDiff.isGitRepository).toBe(true);
    expect(histDiff.baseRef).toBe("HEAD~1");
    expect(histDiff.untrackedFiles).toBeUndefined();
    expect(histDiff.diff).toContain("+export const v = 2;");
    expect(histDiff.diff).not.toContain("HISTORICAL_SECRET");
    expect(histDiff.diff).not.toContain(".env");
    expect(histDiff.diff).not.toContain("secret-ignored.txt");
    expect(histDiff.diff).not.toContain("logo.png");
    expect(histDiff.excludedFiles).toBe(3);

    const tagStatDiff = await executeGitDiffTool(fence, {
      baseRef: "v0.1.0",
      statOnly: true,
    });
    expect(tagStatDiff.baseRef).toBe("v0.1.0");
    expect(tagStatDiff.statOnly).toBe(true);
    expect(tagStatDiff.diff).toContain("src/core.ts | +2 -1");
    expect(tagStatDiff.diff).toContain("1 file changed, 2 insertions(+), 1 deletion(-)");
    expect(tagStatDiff.diff).not.toContain(".env");
    expect(tagStatDiff.diff).not.toContain("secret-ignored.txt");
    expect(tagStatDiff.diff).not.toContain("logo.png");
    expect(tagStatDiff.excludedFiles).toBe(3);

    await writeWorkspaceFile(gitWs.root, "src/core.ts", "export const v = 3;\n");
    await writeWorkspaceFile(gitWs.root, "src/untracked.ts", "export const added = true;\n");
    await writeWorkspaceFile(gitWs.root, "untracked.key", "KEY=secret\n");

    const workingTreeDiff = await executeGitDiffTool(fence, {});
    expect(workingTreeDiff.untrackedFiles).toEqual(["src/untracked.ts"]);
    expect(workingTreeDiff.untrackedFiles).not.toContain("untracked.key");
    expect(workingTreeDiff.excludedFiles).toBeGreaterThanOrEqual(1);
    expect(workingTreeDiff.diff).toContain("+export const v = 3;");

    const workingTreeStat = await executeGitDiffTool(fence, { statOnly: true });
    expect(workingTreeStat.statOnly).toBe(true);
    expect(workingTreeStat.diff).toContain("src/core.ts");
    expect(workingTreeStat.untrackedFiles).toEqual(["src/untracked.ts"]);

    await expect(
      executeGitDiffTool(fence, { baseRef: "nonexistent-ref-xyz" }),
    ).rejects.toBeInstanceOf(ToolExecutionError);

    await expect(
      executeGitDiffTool(fence, { baseRef: "--output=evil" }),
    ).rejects.toBeInstanceOf(InvalidParamsError);

    await expect(
      executeGitDiffTool(fence, { baseRef: "   " }),
    ).rejects.toBeInstanceOf(InvalidParamsError);

    await expect(
      executeGitDiffTool(fence, { baseRef: "HEAD\0bad" }),
    ).rejects.toBeInstanceOf(InvalidParamsError);

    await expect(
      executeGitDiffTool(fence, { staged: true, baseRef: "HEAD~1" }),
    ).rejects.toBeInstanceOf(InvalidParamsError);
  }, GIT_TEST_TIMEOUT_MS);

  it("search supports glob pre-filtering, filesOnly per-file summaries with caps, and safe audit logging without pattern", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(
      ws.root,
      "src/a.ts",
      ["const a = 1;", "const TOKEN = 'x';", "const TOKEN_2 = 'y';"].join("\n"),
    );
    await writeWorkspaceFile(
      ws.root,
      "src/nested/b.tsx",
      ["const b = 1;", "const c = 2;", "export const TOKEN = 'z';"].join("\n"),
    );
    await writeWorkspaceFile(ws.root, "src/c.py", "TOKEN = 1\n");
    await writeWorkspaceFile(ws.root, "docs/readme.md", "TOKEN in docs\n");
    await writeWorkspaceFile(ws.root, ".env", "TOKEN=secret-env\n");

    const fence = await createWorkspaceFence(ws.root);

    const globScoped = await executeSearchTool(fence, {
      pattern: "TOKEN",
      glob: "*.{ts,tsx}",
      contextLines: ZERO,
    });
    expect(globScoped.scannedFiles).toBe(TWO);
    expect(globScoped.hitCount).toBe(THREE);
    expect(globScoped.files).toBeUndefined();
    expect(globScoped.matches.map((entry) => entry.path)).toEqual([
      "src/a.ts",
      "src/nested/b.tsx",
    ]);
    expect(globScoped.matches[ZERO]?.hunks[ZERO]?.matchLines).toEqual([TWO, THREE]);

    const pathGlobScoped = await executeSearchTool(fence, {
      pattern: "TOKEN",
      glob: "src/**/*.py",
      contextLines: ZERO,
    });
    expect(pathGlobScoped.scannedFiles).toBe(ONE);
    expect(pathGlobScoped.hitCount).toBe(ONE);
    expect(pathGlobScoped.matches[ZERO]?.path).toBe("src/c.py");

    const summaryResult = await executeSearchTool(fence, {
      pattern: "TOKEN",
      glob: "*.{ts,tsx}",
      filesOnly: true,
    });
    expect(summaryResult.matches).toEqual([]);
    expect(summaryResult.files).toEqual([
      { path: "src/a.ts", matchCount: TWO, firstLineNumber: TWO },
      { path: "src/nested/b.tsx", matchCount: ONE, firstLineNumber: THREE },
    ]);
    expect(summaryResult.hitCount).toBe(THREE);
    expect(summaryResult.scannedFiles).toBe(TWO);
    expect(summaryResult.truncated).toBe(false);
    expect(summaryResult.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);

    const cappedSummary = await executeSearchTool(fence, {
      pattern: "TOKEN",
      filesOnly: true,
      maxHits: TWO,
    });
    expect(cappedSummary.matches).toEqual([]);
    expect(cappedSummary.files?.length).toBe(2);
    expect(cappedSummary.truncated).toBe(true);
    const summedMatches = (cappedSummary.files ?? []).reduce(
      (acc, entry) => acc + entry.matchCount,
      0,
    );
    expect(cappedSummary.hitCount).toBe(summedMatches);

    await expect(
      executeSearchTool(fence, { pattern: "TOKEN", glob: "   " }),
    ).rejects.toBeInstanceOf(InvalidParamsError);

    const searchAudit = extractAuditMetadata({
      jsonrpc: JSON_RPC_VERSION,
      id: 1,
      method: MCP_METHOD_TOOLS_CALL,
      params: {
        name: TOOL_SEARCH,
        arguments: {
          pattern: "TOP_SECRET_QUERY_PATTERN",
          ignoreCase: true,
          subpath: "src",
          glob: "*.{ts,tsx}",
          filesOnly: true,
          maxHits: 10,
        },
      },
    });
    expect(searchAudit.toolName).toBe(TOOL_SEARCH);
    expect(searchAudit.summary).toContain("subpath=src");
    expect(searchAudit.summary).toContain("ignoreCase=true");
    expect(searchAudit.summary).toContain("glob=*.{ts,tsx}");
    expect(searchAudit.summary).toContain("filesOnly=true");
    expect(searchAudit.summary).toContain("maxHits=10");
    expect(searchAudit.summary).not.toContain("TOP_SECRET_QUERY_PATTERN");

    const defaultCaseAudit = extractAuditMetadata({
      jsonrpc: JSON_RPC_VERSION,
      id: 1,
      method: MCP_METHOD_TOOLS_CALL,
      params: {
        name: TOOL_SEARCH,
        arguments: {
          pattern: "TOP_SECRET_QUERY_PATTERN",
          ignoreCase: false,
        },
      },
    });
    expect(defaultCaseAudit.summary).not.toContain("ignoreCase=");
    expect(defaultCaseAudit.summary).not.toContain("TOP_SECRET_QUERY_PATTERN");

    const treeAudit = extractAuditMetadata({
      jsonrpc: JSON_RPC_VERSION,
      method: MCP_METHOD_TOOLS_CALL,
      params: { name: TOOL_TREE, arguments: { glob: "**/*.ts", includeStats: true } },
    });
    expect(treeAudit.summary).toBe("subpath=. glob=**/*.ts includeStats=true");

    const outlineAudit = extractAuditMetadata({
      jsonrpc: JSON_RPC_VERSION,
      id: 2,
      method: MCP_METHOD_TOOLS_CALL,
      params: {
        name: TOOL_OUTLINE,
        arguments: {
          subpath: "src",
          glob: "src/**/*.rs",
          maxFiles: 15,
          includeImports: true,
        },
      },
    });
    expect(outlineAudit.toolName).toBe(TOOL_OUTLINE);
    expect(outlineAudit.summary).toBe("subpath=src glob=src/**/*.rs maxFiles=15 includeImports=true");
  });

  it("read_lines caches same-file validation and reads across multiple slices in a single batch and enforces byte budgets", async () => {
    const ws = await makeWorkspace();
    const totalLineCount = 180;
    const fileLines = Array.from(
      { length: totalLineCount },
      (_, index) => `row-${String(index + 1).padStart(3, "0")}`,
    );
    await writeWorkspaceFile(ws.root, "src/multi.ts", fileLines.join("\n"));

    const fence = await createWorkspaceFence(ws.root);
    const assertSpy = vi.spyOn(fence, "assertReadableTextFile");
    const readFileSpy = vi.spyOn(fs, "readFile");

    try {
      const multiSlice = await executeReadLinesTool(fence, {
        lineNumbers: false,
        items: [
          { path: "src/multi.ts", startLine: 1, endLine: 3 },
          { path: "src/multi.ts", startLine: 120, endLine: 122 },
          { path: "src/multi.ts", startLine: 179, endLine: 180 },
        ],
      });

      expect(multiSlice.truncated).toBe(false);
      expect(multiSlice.remainingItems).toBe(0);
      expect(multiSlice.items.length).toBe(3);
      expect(multiSlice.items[0]?.content).toBe("row-001\nrow-002\nrow-003");
      expect(multiSlice.items[0]?.totalLines).toBe(totalLineCount);
      expect(multiSlice.items[1]?.content).toBe("row-120\nrow-121\nrow-122");
      expect(multiSlice.items[1]?.totalLines).toBe(totalLineCount);
      expect(multiSlice.items[2]?.content).toBe("row-179\nrow-180");
      expect(multiSlice.items[2]?.totalLines).toBe(totalLineCount);

      expect(assertSpy).toHaveBeenCalledTimes(1);
      expect(readFileSpy).toHaveBeenCalledTimes(1);
    } finally {
      assertSpy.mockRestore();
      readFileSpy.mockRestore();
    }

    const widePayload = "z".repeat(250);
    const largeLines = Array.from(
      { length: 300 },
      (_, index) => `L${String(index + 1).padStart(3, "0")}:${widePayload}`,
    );
    await writeWorkspaceFile(ws.root, "src/large-multi.ts", largeLines.join("\n"));

    const budgetBatch = await executeReadLinesTool(fence, {
      items: [
        { path: "src/large-multi.ts", startLine: 1, endLine: 200 },
        { path: "src/large-multi.ts", startLine: 201, endLine: 300 },
      ],
    });
    expect(budgetBatch.truncated).toBe(true);
    expect(budgetBatch.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
    expect(budgetBatch.items.length).toBeGreaterThanOrEqual(1);
    expect(budgetBatch.remainingItems).toBeGreaterThanOrEqual(0);
  });

  it("enforces read-only git flags/env, canonical diff prefixes under diff.mnemonicPrefix=true, and untracked binary exclusion", async () => {
    const invocation = buildReadOnlyGitInvocation(["status", "--porcelain"], {
      PATH: "/usr/bin",
    });
    expect(invocation.args).toEqual([
      GIT_FLAG_NO_OPTIONAL_LOCKS,
      GIT_FLAG_CONFIG,
      GIT_CONFIG_DISABLE_FSMONITOR,
      "status",
      "--porcelain",
    ]);
    expect(invocation.env[GIT_ENV_OPTIONAL_LOCKS]).toBe(GIT_ENV_DISABLED_VALUE);
    expect(invocation.env[GIT_ENV_TERMINAL_PROMPT]).toBe(GIT_ENV_DISABLED_VALUE);

    const gitWs = await makeWorkspace();
    await initGitRepo(gitWs.root);
    await runGit(gitWs.root, ["config", "diff.mnemonicPrefix", "true"]);
    await runGit(gitWs.root, ["config", "diff.noprefix", "true"]);
    await writeWorkspaceFile(gitWs.root, "src/feature.ts", "export const x = 1;\n");
    await writeWorkspaceFile(gitWs.root, ".env", "SECRET=old\n");
    await runGit(gitWs.root, ["add", "src/feature.ts", ".env"]);
    await runGit(gitWs.root, ["commit", "-m", "initial"]);

    await writeWorkspaceFile(gitWs.root, "src/feature.ts", "export const x = 2;\n");
    await writeWorkspaceFile(gitWs.root, ".env", "SECRET=new-leaked\n");
    await writeWorkspaceFile(gitWs.root, "src/untracked.ts", "export const ok = true;\n");
    await writeWorkspaceFile(gitWs.root, "assets/untracked-logo.png", PNG_HEADER_BYTES);

    const fence = await createWorkspaceFence(gitWs.root);
    const diffResult = await executeGitDiffTool(fence, {});
    expect(diffResult.isGitRepository).toBe(true);
    expect(diffResult.diff).toContain("diff --git a/src/feature.ts b/src/feature.ts");
    expect(diffResult.diff).toContain("+export const x = 2;");
    expect(diffResult.diff).not.toContain(".env");
    expect(diffResult.diff).not.toContain("new-leaked");
    expect(diffResult.untrackedFiles).toEqual(["src/untracked.ts"]);
    expect(diffResult.untrackedFiles).not.toContain("assets/untracked-logo.png");
    expect(diffResult.excludedFiles).toBeGreaterThanOrEqual(ONE + ONE);
  }, GIT_TEST_TIMEOUT_MS);

  it("terminates catastrophic regex backtracking on deadline without freezing the main event loop and enforces MAX_SEARCH_PATTERN_LENGTH", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(
      ws.root,
      "redos.txt",
      `${"a".repeat(REDOS_INPUT_REPEATS)}!\n`,
    );
    const fence = await createWorkspaceFence(ws.root);

    await expect(
      executeSearchTool(fence, {
        pattern: "a".repeat(MAX_SEARCH_PATTERN_LENGTH + ONE),
        mode: "regex",
      }),
    ).rejects.toBeInstanceOf(InvalidParamsError);

    let eventLoopTicks = ZERO;
    const tickTimer = setInterval(() => {
      eventLoopTicks += ONE;
    }, EVENT_LOOP_TICK_INTERVAL_MS);

    try {
      let caughtError: unknown;
      try {
        await executeSearchTool(
          fence,
          { pattern: "(a+)+$", mode: "regex" },
          { regexTimeoutMs: REDOS_REGEX_TIMEOUT_MS },
        );
      } catch (error) {
        caughtError = error;
      }

      expect(caughtError).toBeInstanceOf(ToolExecutionError);
      expect((caughtError as Error).message).toBe(
        ERROR_MESSAGE_SEARCH_REGEX_TIMEOUT,
      );
      expect(eventLoopTicks).toBeGreaterThan(ZERO);
    } finally {
      clearInterval(tickTimer);
    }
  });

  it("search merges overlapping context by file with zero duplicate lines and keeps compact payloads", async () => {
    const ws = await makeWorkspace();
    const constantLines: string[] = [];
    for (let index = ONE; index <= SEARCH_DEDUP_MATCH_COUNT; index += ONE) {
      constantLines.push(`export const CONST_VALUE_${index} = ${index};`);
      if (index % THREE === ZERO) {
        constantLines.push("");
      }
    }
    await writeWorkspaceFile(ws.root, "shared/src/constants.ts", constantLines.join("\n"));

    const fence = await createWorkspaceFence(ws.root);
    const result = await executeSearchTool(fence, {
      pattern: "export const",
      contextLines: DEFAULT_SEARCH_CONTEXT_LINES,
      maxHits: DEFAULT_SEARCH_MAX_HITS,
    });

    expect(result.hitCount).toBe(SEARCH_DEDUP_MATCH_COUNT);
    expect(result.truncated).toBe(false);
    expect(result.matches.length).toBe(ONE);
    expect(result.byteLength).toBeLessThan(SEARCH_DEDUP_COMPACT_MAX_BYTES);

    const fileEntry = result.matches[ZERO];
    expect(fileEntry?.path).toBe("shared/src/constants.ts");
    expect(fileEntry?.hunks.length).toBe(ONE);

    const seenLineNumbers = new Set<number>();
    for (const hunk of fileEntry?.hunks ?? []) {
      const linesInHunk = hunk.content.split("\n");
      expect(linesInHunk.length).toBe(hunk.endLine - hunk.startLine + ONE);
      for (let lineNo = hunk.startLine; lineNo <= hunk.endLine; lineNo += ONE) {
        expect(seenLineNumbers.has(lineNo)).toBe(false);
        seenLineNumbers.add(lineNo);
      }
    }
    expect(seenLineNumbers.size).toBe(constantLines.length);
  });

  it("search clips oversized lines and trims surrounding context before dropping valid matches under budget", async () => {
    const ws = await makeWorkspace();
    const giantContextLine = "A".repeat(OVERSIZED_LINE_CHARS);
    await writeWorkspaceFile(
      ws.root,
      "minified-neighbor.ts",
      [giantContextLine, "export const VALID_NEIGHBOR_MATCH = true;", giantContextLine].join("\n"),
    );

    const deepLine = `${"x".repeat(OVERSIZED_DEEP_OFFSET_CHARS)}DEEP_NEEDLE_TOKEN${"y".repeat(OVERSIZED_DEEP_OFFSET_CHARS)}`;
    await writeWorkspaceFile(ws.root, "minified-deep.ts", deepLine);

    const fence = await createWorkspaceFence(ws.root);

    const neighborResult = await executeSearchTool(fence, {
      pattern: "VALID_NEIGHBOR_MATCH",
      subpath: "minified-neighbor.ts",
      contextLines: TWO,
    });
    expect(neighborResult.hitCount).toBe(ONE);
    expect(neighborResult.truncated).toBe(false);
    expect(neighborResult.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
    const neighborHunk = neighborResult.matches[ZERO]?.hunks[ZERO];
    expect(neighborHunk?.matchLines).toEqual([TWO]);
    expect(neighborHunk?.lineTruncated).toBe(true);
    const neighborLines = neighborHunk?.content.split("\n") ?? [];
    expect(neighborLines[ZERO]?.length).toBeLessThanOrEqual(MAX_SEARCH_LINE_CHARS);
    expect(neighborLines[ZERO]?.endsWith(LINE_TRUNCATION_MARKER)).toBe(true);
    expect(neighborLines[ONE]).toBe("export const VALID_NEIGHBOR_MATCH = true;");
    expect(neighborLines[TWO]?.length).toBeLessThanOrEqual(MAX_SEARCH_LINE_CHARS);

    const deepResult = await executeSearchTool(fence, {
      pattern: "DEEP_NEEDLE_TOKEN",
      subpath: "minified-deep.ts",
      contextLines: ZERO,
    });
    expect(deepResult.hitCount).toBe(ONE);
    const deepHunk = deepResult.matches[ZERO]?.hunks[ZERO];
    expect(deepHunk?.lineTruncated).toBe(true);
    expect(deepHunk?.content.length).toBeLessThanOrEqual(MAX_SEARCH_LINE_CHARS);
    expect(deepHunk?.content).toContain("DEEP_NEEDLE_TOKEN");

    const ignoreCaseDeepResult = await executeSearchTool(fence, {
      pattern: "deep_needle_token",
      ignoreCase: true,
      subpath: "minified-deep.ts",
      contextLines: ZERO,
    });
    expect(ignoreCaseDeepResult.hitCount).toBe(ONE);
    const ignoreCaseDeepHunk = ignoreCaseDeepResult.matches[ZERO]?.hunks[ZERO];
    expect(ignoreCaseDeepHunk?.lineTruncated).toBe(true);
    expect(ignoreCaseDeepHunk?.content.length).toBeLessThanOrEqual(MAX_SEARCH_LINE_CHARS);
    expect(ignoreCaseDeepHunk?.content).toContain("DEEP_NEEDLE_TOKEN");

    const budgetWs = await makeWorkspace();
    const longCtx = "c".repeat(BUDGET_FILL_CONTEXT_LINE_CHARS);
    const blocks: string[] = [];
    for (let blockIdx = ONE; blockIdx <= BUDGET_FILL_BLOCK_COUNT; blockIdx += ONE) {
      for (let pad = ZERO; pad < MAX_SEARCH_CONTEXT_LINES; pad += ONE) {
        blocks.push(`pre_${blockIdx}_${pad}_${longCtx}`);
      }
      blocks.push(`TARGET_BUDGET_HIT_${blockIdx}`);
      for (let pad = ZERO; pad < MAX_SEARCH_CONTEXT_LINES; pad += ONE) {
        blocks.push(`post_${blockIdx}_${pad}_${longCtx}`);
      }
      for (let sep = ZERO; sep < BUDGET_FILL_SEPARATOR_LINES; sep += ONE) {
        blocks.push(`sep_${blockIdx}_${sep}`);
      }
    }
    await writeWorkspaceFile(budgetWs.root, "budget.txt", blocks.join("\n"));

    const budgetFence = await createWorkspaceFence(budgetWs.root);
    const budgetResult = await executeSearchTool(budgetFence, {
      pattern: "TARGET_BUDGET_HIT_",
      contextLines: MAX_SEARCH_CONTEXT_LINES,
      maxHits: DEFAULT_SEARCH_MAX_HITS,
    });
    expect(budgetResult.truncated).toBe(true);
    expect(budgetResult.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
    const hunks = budgetResult.matches[ZERO]?.hunks ?? [];
    expect(hunks.length).toBeGreaterThan(ONE);
    const lastHunk = hunks[hunks.length - ONE];
    const fullContextSpanLines = MAX_SEARCH_CONTEXT_LINES * TWO + ONE;
    expect((lastHunk?.endLine ?? ZERO) - (lastHunk?.startLine ?? ZERO) + ONE).toBeLessThan(
      fullContextSpanLines,
    );
    expect(lastHunk?.content).toContain("TARGET_BUDGET_HIT_");
  });

  it("search supports ignoreCase in literal, regex, and filesOnly modes while keeping case-sensitive default and preserving line casing", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(
      ws.root,
      "src/mixed.ts",
      [
        "export const MixedNeedle = 1;",
        "export const OTHER = 2;",
        "export const mixedneedle = 3;",
        "export const MIXEDNEEDLE = 4;",
      ].join("\n"),
    );
    await writeWorkspaceFile(ws.root, "src/second.ts", "const label = 'MixedNeedle';\n");

    const fence = await createWorkspaceFence(ws.root);

    const defaultLiteral = await executeSearchTool(fence, {
      pattern: "mixedneedle",
      contextLines: ZERO,
    });
    expect(defaultLiteral.hitCount).toBe(ONE);
    expect(defaultLiteral.matches[ZERO]?.hunks[ZERO]?.matchLines).toEqual([THREE]);

    const explicitFalseLiteral = await executeSearchTool(fence, {
      pattern: "mixedneedle",
      ignoreCase: false,
      contextLines: ZERO,
    });
    expect(explicitFalseLiteral.hitCount).toBe(ONE);

    const insensitiveLiteral = await executeSearchTool(fence, {
      pattern: "mixedneedle",
      ignoreCase: true,
      contextLines: ZERO,
    });
    expect(insensitiveLiteral.hitCount).toBe(FOUR);
    expect(insensitiveLiteral.matches[ZERO]?.hunks).toEqual([
      {
        startLine: ONE,
        endLine: ONE,
        matchLines: [ONE],
        content: "export const MixedNeedle = 1;",
      },
      {
        startLine: THREE,
        endLine: FOUR,
        matchLines: [THREE, FOUR],
        content: ["export const mixedneedle = 3;", "export const MIXEDNEEDLE = 4;"].join("\n"),
      },
    ]);
    expect(insensitiveLiteral.matches[ONE]?.hunks[ZERO]?.content).toBe(
      "const label = 'MixedNeedle';",
    );

    const defaultRegex = await executeSearchTool(fence, {
      pattern: "^export const mixedneedle = \\d+;$",
      mode: "regex",
      contextLines: ZERO,
    });
    expect(defaultRegex.hitCount).toBe(ONE);

    const insensitiveRegex = await executeSearchTool(fence, {
      pattern: "^export const mixedneedle = \\d+;$",
      mode: "regex",
      ignoreCase: true,
      contextLines: ZERO,
    });
    expect(insensitiveRegex.hitCount).toBe(THREE);
    expect(insensitiveRegex.matches[ZERO]?.hunks).toEqual([
      {
        startLine: ONE,
        endLine: ONE,
        matchLines: [ONE],
        content: "export const MixedNeedle = 1;",
      },
      {
        startLine: THREE,
        endLine: FOUR,
        matchLines: [THREE, FOUR],
        content: ["export const mixedneedle = 3;", "export const MIXEDNEEDLE = 4;"].join("\n"),
      },
    ]);

    const filesOnlyInsensitive = await executeSearchTool(fence, {
      pattern: "MIXEDNEEDLE",
      ignoreCase: true,
      filesOnly: true,
    });
    expect(filesOnlyInsensitive.hitCount).toBe(FOUR);
    expect(filesOnlyInsensitive.files).toEqual([
      { path: "src/mixed.ts", matchCount: THREE, firstLineNumber: ONE },
      { path: "src/second.ts", matchCount: ONE, firstLineNumber: ONE },
    ]);
  });

  it("read_lines returns a UTF-8-safe clipped preview with continuation for 70 KB single lines without empty batches", async () => {
    const ws = await makeWorkspace();
    const oversizedUtf8Line = EMOJI_CHUNK.repeat(EMOJI_REPEAT_COUNT);
    expect(Buffer.byteLength(oversizedUtf8Line, "utf8")).toBeGreaterThan(
      DEFAULT_RESPONSE_BYTE_BUDGET,
    );
    await writeWorkspaceFile(
      ws.root,
      "with-giant-middle.txt",
      ["header-line", oversizedUtf8Line, "footer-line"].join("\n"),
    );
    await writeWorkspaceFile(
      ws.root,
      "single-giant-line.js",
      `const bundle="${"m".repeat(OVERSIZED_LINE_CHARS)}";`,
    );

    const fence = await createWorkspaceFence(ws.root);

    const middleRead = await executeReadLinesTool(fence, {
      items: [{ path: "with-giant-middle.txt", startLine: TWO, endLine: THREE }],
    });
    expect(middleRead.truncated).toBe(true);
    expect(middleRead.remainingItems).toBe(ZERO);
    expect(middleRead.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
    expect(Buffer.byteLength(JSON.stringify(middleRead), "utf8")).toBeLessThanOrEqual(
      DEFAULT_RESPONSE_BYTE_BUDGET,
    );
    expect(middleRead.items.length).toBe(ONE);

    const clippedItem = middleRead.items[ZERO];
    expect(clippedItem?.startLine).toBe(TWO);
    expect(clippedItem?.endLine).toBe(TWO);
    expect(clippedItem?.totalLines).toBe(THREE);
    expect(clippedItem?.truncated).toBe(true);
    expect(clippedItem?.lineTruncated).toBe(true);
    expect(clippedItem?.oversizedLines).toEqual([TWO]);
    expect(clippedItem?.nextStartLine).toBe(THREE);
    expect(clippedItem?.content.startsWith(`L2: ${EMOJI_CHUNK}`)).toBe(true);
    expect(clippedItem?.content.endsWith(LINE_TRUNCATION_MARKER)).toBe(true);
    expect(() =>
      new TextDecoder(UTF8_DECODER_LABEL, { fatal: true }).decode(
        Buffer.from(clippedItem?.content ?? "", "utf8"),
      ),
    ).not.toThrow();

    const followUp = await executeReadLinesTool(fence, {
      items: [{ path: "with-giant-middle.txt", startLine: clippedItem?.nextStartLine, endLine: THREE }],
    });
    expect(followUp.truncated).toBe(false);
    expect(followUp.items[ZERO]?.content).toBe("L3: footer-line");
    expect(followUp.items[ZERO]?.lineTruncated).toBeUndefined();

    const singleLineRead = await executeReadLinesTool(fence, {
      items: [{ path: "single-giant-line.js", startLine: ONE }],
    });
    expect(singleLineRead.truncated).toBe(true);
    expect(singleLineRead.items.length).toBe(ONE);
    expect(singleLineRead.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
    const singleItem = singleLineRead.items[ZERO];
    expect(singleItem?.startLine).toBe(ONE);
    expect(singleItem?.endLine).toBe(ONE);
    expect(singleItem?.totalLines).toBe(ONE);
    expect(singleItem?.lineTruncated).toBe(true);
    expect(singleItem?.oversizedLines).toEqual([ONE]);
    expect(singleItem?.nextStartLine).toBeUndefined();
    expect(singleItem?.content.startsWith('L1: const bundle="')).toBe(true);
    expect(singleItem?.content.endsWith(LINE_TRUNCATION_MARKER)).toBe(true);
  });

  it("git_diff allows explicit deleted and renamed source paths and literal bracket pathspecs while rejecting deleted secrets, binaries, and escapes", async () => {
    const gitWs = await makeWorkspace();
    await initGitRepo(gitWs.root);
    await writeWorkspaceFile(gitWs.root, "src/removed.ts", "export const removed = true;\n");
    await writeWorkspaceFile(gitWs.root, "src/old-name.ts", "export const renamed = 1;\n");
    await writeWorkspaceFile(gitWs.root, "routes/[id]/page.ts", "export const page = 1;\n");
    await writeWorkspaceFile(gitWs.root, ".env", "DELETED_SECRET=top-secret\n");
    await writeWorkspaceFile(gitWs.root, "deleted.png", PNG_HEADER_BYTES);
    await runGit(gitWs.root, [
      "add",
      "-f",
      "src/removed.ts",
      "src/old-name.ts",
      "routes/[id]/page.ts",
      ".env",
      "deleted.png",
    ]);
    await runGit(gitWs.root, ["commit", "-m", "initial"]);

    await fs.unlink(path.join(gitWs.root, "src/removed.ts"));
    await fs.rename(
      path.join(gitWs.root, "src/old-name.ts"),
      path.join(gitWs.root, "src/new-name.ts"),
    );
    await fs.unlink(path.join(gitWs.root, ".env"));
    await fs.unlink(path.join(gitWs.root, "deleted.png"));
    await writeWorkspaceFile(gitWs.root, "routes/[id]/page.ts", "export const page = 2;\n");

    const escapeLinkDir = path.join(gitWs.root, "escaped-dir");
    await createDirEscapeLink(gitWs.outsideRoot, escapeLinkDir);

    const fence = await createWorkspaceFence(gitWs.root);

    const deletedDiff = await executeGitDiffTool(fence, {
      paths: ["src/removed.ts"],
    });
    expect(deletedDiff.isGitRepository).toBe(true);
    expect(deletedDiff.diff).toContain("diff --git a/src/removed.ts b/src/removed.ts");
    expect(deletedDiff.diff).toContain("-export const removed = true;");

    const renamedOldDiff = await executeGitDiffTool(fence, {
      paths: ["src/old-name.ts"],
    });
    expect(renamedOldDiff.diff).toContain("diff --git a/src/old-name.ts b/src/old-name.ts");
    expect(renamedOldDiff.diff).toContain("-export const renamed = 1;");

    const bracketDiff = await executeGitDiffTool(fence, {
      paths: ["routes/[id]/page.ts"],
    });
    expect(bracketDiff.diff).toContain("diff --git a/routes/[id]/page.ts b/routes/[id]/page.ts");
    expect(bracketDiff.diff).toContain("+export const page = 2;");

    await expect(
      executeGitDiffTool(fence, { paths: [".env"] }),
    ).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "SECRET_DENIED",
    });

    await expect(
      executeGitDiffTool(fence, { paths: ["deleted.png"] }),
    ).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "BINARY_FILE",
    });

    await expect(
      executeGitDiffTool(fence, { paths: ["escaped-dir/missing.ts"] }),
    ).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "SYMLINK_ESCAPE",
    });

    await expect(
      executeGitDiffTool(fence, { paths: ["../outside/missing.ts"] }),
    ).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "PATH_TRAVERSAL",
    });
  }, GIT_TEST_TIMEOUT_MS);

  it("tree includeGit reports explicit unavailable and incomplete flags when git subcommands fail without leaking local paths", async () => {
    const gitWs = await makeWorkspace();
    await initGitRepo(gitWs.root);
    await writeWorkspaceFile(gitWs.root, "src/app.ts", "export const ok = 1;\n");
    await runGit(gitWs.root, ["add", "src/app.ts"]);
    await runGit(gitWs.root, ["commit", "-m", "initial"]);

    const fence = await createWorkspaceFence(gitWs.root);

    const statusFailedTree = await executeTreeTool(
      fence,
      { includeGit: true },
      {
        runGit: async (cwd, args) => {
          if (args.includes("status")) {
            throw new Error(`git status timed out in ${gitWs.root}`);
          }
          return await runGitCommand(cwd, args);
        },
      },
    );
    expect(statusFailedTree.truncated).toBe(true);
    expect(JSON.stringify(statusFailedTree)).not.toContain(gitWs.root);
    expect(statusFailedTree.git?.isGitRepository).toBe(true);
    if (statusFailedTree.git?.isGitRepository) {
      expect(statusFailedTree.git.incomplete).toBe(true);
      expect(statusFailedTree.git.statusUnavailable).toBe(true);
      expect(statusFailedTree.git.diffStatUnavailable).toBeUndefined();
      expect(statusFailedTree.git.truncated).toBe(true);
    }

    const diffStatFailedTree = await executeTreeTool(
      fence,
      { includeGit: true },
      {
        runGit: async (cwd, args) => {
          if (args.includes("--numstat")) {
            throw new Error(`git diff failed in ${gitWs.root}`);
          }
          return await runGitCommand(cwd, args);
        },
      },
    );
    expect(diffStatFailedTree.truncated).toBe(true);
    expect(JSON.stringify(diffStatFailedTree)).not.toContain(gitWs.root);
    expect(diffStatFailedTree.git?.isGitRepository).toBe(true);
    if (diffStatFailedTree.git?.isGitRepository) {
      expect(diffStatFailedTree.git.incomplete).toBe(true);
      expect(diffStatFailedTree.git.diffStatUnavailable).toBe(true);
      expect(diffStatFailedTree.git.statusUnavailable).toBeUndefined();
      expect(diffStatFailedTree.git.truncated).toBe(true);
    }

    const logFailedTree = await executeTreeTool(
      fence,
      { includeGit: true },
      {
        runGit: async (cwd, args) => {
          if (args.includes("log")) {
            throw new Error(`git log failed in ${gitWs.root}`);
          }
          return await runGitCommand(cwd, args);
        },
      },
    );
    expect(logFailedTree.truncated).toBe(true);
    expect(logFailedTree.git?.isGitRepository).toBe(true);
    if (logFailedTree.git?.isGitRepository) {
      expect(logFailedTree.git.incomplete).toBe(true);
      expect(logFailedTree.git.recentCommitsUnavailable).toBe(true);
      expect(logFailedTree.git.truncated).toBe(true);
    }
  }, GIT_TEST_TIMEOUT_MS);
});
