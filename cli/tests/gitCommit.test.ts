import fs from "node:fs/promises";
import path from "node:path";
import { MAX_GIT_REF_LENGTH } from "@dirpeek/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { ONE, UTF8_ENCODING, ZERO } from "../src/constants.js";
import { InvalidParamsError, SecurityFenceError, ToolExecutionError } from "../src/errors.js";
import { validateGitDiffInput } from "../src/mcp/schemas.js";
import { createWorkspaceFence } from "../src/security/workspaceFence.js";
import { executeGitDiffTool } from "../src/tools/gitDiff.js";
import { createTempWorkspace, initGitRepo, runGit, writeWorkspaceFile } from "./helpers.js";

const GIT_TEST_TIMEOUT_MS = 15000;
const SMALL_DIFF_BYTES = 45;
const EXCLUDED_FILES = 4;
const COMMIT_ALL = ["add", "-f", "."];
const COMMIT_MESSAGE = ["commit", "-m"];
const DIFF_HEADER = "diff --git a/app.ts b/app.ts";
const DELETED = "routes/[id]/page.ts";
const OTHER_ROUTE = "routes/i/page.ts";
const COMMIT = "HEAD";
const SHORT_HASH_ARGS = ["rev-parse", "--short", COMMIT];
const COMMIT_DATE_ARGS = ["show", "-s", "--format=%cI", COMMIT];
const REMOVE_ROUTES_ARGS = ["rm", "-r", "routes"];
const CURRENT_BRANCH_ARGS = ["branch", "--show-current"];
const CREATE_SIDE_ARGS = ["checkout", "-b", "side"];
const MERGE_SIDE_ARGS = ["merge", "--no-ff", "side", "-m", "Merge feature"];
let root: string;

async function commitFiles(subject: string): Promise<void> {
  await runGit(root, COMMIT_ALL);
  await runGit(root, [...COMMIT_MESSAGE, subject]);
}

describe("git_diff single-commit inspection", () => {
  beforeEach(async () => {
    const workspace = await createTempWorkspace("dirpeek-commit-");
    root = workspace.root;
    await initGitRepo(root);
    return workspace.cleanup;
  });

  it("pins patches and stats to the selected commit and limits diff bytes", async () => {
    await writeWorkspaceFile(root, "app.ts", "original\n");
    await commitFiles("Initial");
    await writeWorkspaceFile(root, "app.ts", "historical\n");
    await commitFiles("Change application");
    const hash = (await runGit(root, SHORT_HASH_ARGS)).trim();
    const date = (await runGit(root, COMMIT_DATE_ARGS)).trim();
    await writeWorkspaceFile(root, "app.ts", "later\n");
    await commitFiles("Later change");
    await writeWorkspaceFile(root, "app.ts", "working copy\n");
    await writeWorkspaceFile(root, "untracked.ts", "private\n");
    await runGit(root, ["config", "diff.mnemonicPrefix", "true"]);
    await runGit(root, ["config", "diff.noprefix", "true"]);
    const fence = await createWorkspaceFence(root);
    const patch = await executeGitDiffTool(fence, validateGitDiffInput({ commit: hash, staged: false }));
    expect(patch.commit).toBe(hash);
    expect(patch.commitInfo).toEqual({ hash, date, subject: "Change application" });
    expect(patch.diff).toContain(DIFF_HEADER);
    expect(patch.diff).toContain("-original\n+historical");
    expect(patch.diff).not.toMatch(/later|working copy/);
    expect(patch).not.toHaveProperty("untrackedFiles");
    expect(JSON.stringify(patch)).not.toContain("dirpeek-test@example.com");
    expect(patch.byteLength).toBe(Buffer.byteLength(patch.diff, UTF8_ENCODING));

    const stat = await executeGitDiffTool(fence, { commit: "HEAD~1", statOnly: true });
    expect(stat.commitInfo).toEqual(patch.commitInfo);
    expect(stat.diff).toContain("app.ts | +1 -1");
    expect(stat.diff).not.toContain(DIFF_HEADER);
    expect(stat).not.toHaveProperty("untrackedFiles");
    const partial = await executeGitDiffTool(fence, { commit: hash, maxBytes: SMALL_DIFF_BYTES });
    expect(partial.truncated).toBe(true);
    expect(partial.diff).toBe(DIFF_HEADER);
    expect(partial.byteLength).toBeLessThanOrEqual(SMALL_DIFF_BYTES);
  }, GIT_TEST_TIMEOUT_MS);

  it("compares a root commit to the empty tree and fences historical patches and stats", async () => {
    await writeWorkspaceFile(root, "app.ts", "original\n");
    await writeWorkspaceFile(root, ".env", "HIDDEN_SECRET\n");
    await writeWorkspaceFile(root, "ignored.ts", "HIDDEN_IGNORED\n");
    await writeWorkspaceFile(root, "image.png", "HIDDEN_IMAGE\n");
    await writeWorkspaceFile(root, "opaque.txt", "HIDDEN_BINARY\0data");
    await commitFiles("Root");
    await writeWorkspaceFile(root, ".gitignore", "ignored.ts\n");
    await runGit(root, ["rm", ".env", "ignored.ts", "image.png", "opaque.txt"]);
    await commitFiles("Remove files");
    const fence = await createWorkspaceFence(root);
    for (const statOnly of [true, false]) {
      const result = await executeGitDiffTool(fence, { commit: "HEAD~1", statOnly });
      expect(result.commitInfo?.subject).toBe("Root");
      expect(result.diff).toContain(statOnly ? "app.ts | +1 -0" : "+original");
      expect(result.diff).not.toMatch(/HIDDEN|\.env|ignored\.ts|image\.png|opaque\.txt/);
      expect(result.excludedFiles).toBe(EXCLUDED_FILES);
      expect(result.truncated).toBe(false);
    }
    for (const file of [".env", "ignored.ts", "image.png", "../escape"]) {
      await expect(executeGitDiffTool(fence, { commit: COMMIT, paths: [file] }))
        .rejects.toBeInstanceOf(SecurityFenceError);
    }
  }, GIT_TEST_TIMEOUT_MS);

  it("handles deleted and renamed paths literally, including bracket names", async () => {
    await writeWorkspaceFile(root, DELETED, "deleted route\n");
    await writeWorkspaceFile(root, OTHER_ROUTE, "keep separate\n");
    await writeWorkspaceFile(root, "old.ts", "renamed\n");
    await commitFiles("Initial");
    await runGit(root, REMOVE_ROUTES_ARGS);
    await runGit(root, ["mv", "old.ts", "new.ts"]);
    await commitFiles("Remove and rename");
    const fence = await createWorkspaceFence(root);
    const deleted = await executeGitDiffTool(fence, { commit: COMMIT, paths: [DELETED] });
    expect(deleted.diff).toContain("-deleted route");
    expect(deleted.diff).not.toContain(OTHER_ROUTE);
    expect(deleted.diff).not.toContain("old.ts");
    const renamed = await executeGitDiffTool(fence, { commit: COMMIT, paths: ["old.ts"] });
    expect(renamed.diff).toContain("-renamed");
    const stat = await executeGitDiffTool(fence, { commit: COMMIT, statOnly: true, paths: [DELETED] });
    expect(stat.diff).toContain(`${DELETED} | +0 -1`);
    expect(stat.diff).not.toContain(OTHER_ROUTE);
  }, GIT_TEST_TIMEOUT_MS);

  it("reports the merge against only its first parent, scoped to the latched directory", async () => {
    await writeWorkspaceFile(root, "src/base.ts", "base\n");
    await commitFiles("Initial");
    const main = (await runGit(root, CURRENT_BRANCH_ARGS)).trim();
    await runGit(root, CREATE_SIDE_ARGS);
    await writeWorkspaceFile(root, "src/side.ts", "feature\n");
    await writeWorkspaceFile(root, "outside.ts", "outside\n");
    await commitFiles("Feature");
    await runGit(root, ["checkout", main]);
    await writeWorkspaceFile(root, "src/main.ts", "main\n");
    await commitFiles("Main");
    await runGit(root, MERGE_SIDE_ARGS);
    const fence = await createWorkspaceFence(path.join(root, "src"));
    const patch = await executeGitDiffTool(fence, { commit: COMMIT });
    expect(patch.diff.match(/diff --git/g)).toHaveLength(ONE);
    expect(patch.diff).toContain("+feature");
    expect(patch.diff).not.toMatch(/outside|main\.ts/);
    expect(patch.excludedFiles).toBe(ZERO);
    const stat = await executeGitDiffTool(fence, { commit: COMMIT, statOnly: true });
    expect(stat.diff).toContain("side.ts | +1 -0");
    expect(stat.diff).toContain("1 file changed");
  }, GIT_TEST_TIMEOUT_MS);

  it("rejects invalid references and incompatible modes before execution", async () => {
    const fence = await createWorkspaceFence(root);
    const invalid = ["", " ", "--output=evil", "  -p", "HEAD\0", "HEAD\n", "a".repeat(MAX_GIT_REF_LENGTH + ONE)];
    for (const input of [
      ...invalid.map((commit) => ({ commit })),
      { commit: COMMIT, staged: true },
      { commit: COMMIT, baseRef: COMMIT },
    ]) {
      expect(() => validateGitDiffInput(input)).toThrow(InvalidParamsError);
      await expect(executeGitDiffTool(fence, input)).rejects.toBeInstanceOf(InvalidParamsError);
    }
    await expect(executeGitDiffTool(fence, { commit: "unknown-ref" })).rejects.toBeInstanceOf(ToolExecutionError);
    await expect(fs.stat(path.join(root, "evil"))).rejects.toMatchObject({ code: "ENOENT" });
  }, GIT_TEST_TIMEOUT_MS);
});
