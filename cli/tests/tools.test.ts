import { DEFAULT_READ_LINES_LIMIT } from "@dirpeek/shared";
import { afterEach, describe, expect, it } from "vitest";
import { InvalidParamsError, SecurityFenceError, ToolExecutionError } from "../src/errors.js";
import { createWorkspaceFence } from "../src/security/workspaceFence.js";
import { executeGitDiffTool } from "../src/tools/gitDiff.js";
import { executeReadLinesTool } from "../src/tools/readLines.js";
import { executeSearchTool } from "../src/tools/search.js";
import { executeTreeTool } from "../src/tools/tree.js";
import {
  createTempWorkspace,
  initGitRepo,
  runGit,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const workspaces: TempWorkspace[] = [];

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
      contextLines: 1,
    });
    expect(literalResult.hitCount).toBe(3);
    expect(literalResult.truncated).toBe(false);
    expect(literalResult.hits.some((hit) => hit.path === ".env")).toBe(false);

    const firstHit = literalResult.hits[0];
    expect(firstHit?.path).toBe("src/alpha.ts");
    expect(firstHit?.lineNumber).toBe(2);
    expect(firstHit?.before).toEqual([{ lineNumber: 1, text: "const before = 0;" }]);
    expect(firstHit?.after).toEqual([{ lineNumber: 3, text: "const after = 2;" }]);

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
    expect(batchResult.items[0]?.content).toBe(["line2", "line3", "line4"].join("\n"));
    expect(batchResult.items[0]?.totalLines).toBe(5);
    expect(batchResult.items[1]?.content).toBe(["alpha", "beta"].join("\n"));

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
    expect(cappedResult.byteLength).toBeLessThanOrEqual(65536);
    expect(cappedResult.remainingItems).toBe(1);

    const firstOut = cappedResult.items[0];
    expect(firstOut?.truncated).toBe(true);
    expect(firstOut?.nextStartLine).toBeDefined();
    expect(firstOut?.nextStartLine).toBe((firstOut?.endLine ?? 0) + 1);
    const emittedLines = firstOut?.content.split("\n") ?? [];
    expect(emittedLines.length).toBe((firstOut?.endLine ?? 0) - (firstOut?.startLine ?? 1) + 1);
    for (const line of emittedLines) {
      expect(line.length).toBe(255);
    }

    const continuation = await executeReadLinesTool(fence, {
      items: [{ path: "large.txt", startLine: firstOut?.nextStartLine, endLine: 350 }],
    });
    const secondOut = continuation.items[0];
    expect(secondOut?.startLine).toBe(firstOut?.nextStartLine);
    expect(secondOut?.content.startsWith(`L${String(firstOut?.nextStartLine).padStart(3, "0")}:`)).toBe(
      true,
    );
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
  });
});
