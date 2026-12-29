import path from "node:path";
import {
  JSON_RPC_VERSION,
  MAX_GIT_DIFF_UNTRACKED_FILES,
  MAX_SCANNABLE_FILE_BYTES,
  MCP_METHOD_TOOLS_CALL,
  TOOL_GIT_DIFF,
} from "@dirpeek/shared";
import { afterEach, describe, expect, it } from "vitest";
import { ONE, UTF8_ENCODING, ZERO } from "../src/constants.js";
import { InvalidParamsError } from "../src/errors.js";
import { validateGitDiffInput } from "../src/mcp/schemas.js";
import { extractAuditMetadata } from "../src/relay/audit.js";
import { createWorkspaceFence } from "../src/security/workspaceFence.js";
import { executeGitDiffTool } from "../src/tools/gitDiff.js";
import {
  createDirEscapeLink,
  createTempWorkspace,
  initGitRepo,
  runGit,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const GIT_TEST_TIMEOUT_MS = 15000;
const SMALL_PATCH_MAX_BYTES = 120;
const SMALL_STAT_MAX_BYTES = 40;
const PNG_SIGNATURE_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const DISGUISED_BINARY_CONTENT = Buffer.from("header\0binary-secret-payload");
const FILE_PAD_WIDTH = 3;
const EXPECTED_MIN_EXCLUDED_FILES = 9;
const workspaces: TempWorkspace[] = [];

afterEach(async () => {
  while (workspaces.length > ZERO) {
    const ws = workspaces.pop();
    if (ws !== undefined) {
      await ws.cleanup();
    }
  }
});

async function makeWorkspace(): Promise<TempWorkspace> {
  const ws = await createTempWorkspace("dirpeek-untracked-");
  workspaces.push(ws);
  return ws;
}

describe("git_diff includeUntracked", () => {
  it("validates incompatible combinations and records audit metadata only when enabled", async () => {
    const ws = await makeWorkspace();
    await initGitRepo(ws.root);
    const fence = await createWorkspaceFence(ws.root);

    for (const invalidInput of [
      { staged: true, includeUntracked: true },
      { commit: "HEAD", includeUntracked: true },
    ]) {
      expect(() => validateGitDiffInput(invalidInput)).toThrow(InvalidParamsError);
      await expect(executeGitDiffTool(fence, invalidInput)).rejects.toBeInstanceOf(
        InvalidParamsError,
      );
    }

    expect(validateGitDiffInput({ staged: false, includeUntracked: true })).toEqual({
      staged: false,
      includeUntracked: true,
    });
    expect(validateGitDiffInput({ staged: true, includeUntracked: false })).toEqual({
      staged: true,
      includeUntracked: false,
    });
    expect(validateGitDiffInput({ commit: "HEAD", includeUntracked: false })).toEqual({
      commit: "HEAD",
      includeUntracked: false,
    });

    const enabledAudit = extractAuditMetadata({
      jsonrpc: JSON_RPC_VERSION,
      id: ONE,
      method: MCP_METHOD_TOOLS_CALL,
      params: {
        name: TOOL_GIT_DIFF,
        arguments: { baseRef: "HEAD~1", includeUntracked: true, statOnly: true },
      },
    });
    expect(enabledAudit.toolName).toBe(TOOL_GIT_DIFF);
    expect(enabledAudit.summary).toContain("includeUntracked=true");
    expect(enabledAudit.summary).toContain("baseRef=HEAD~1");
    expect(enabledAudit.summary).toContain("statOnly=true");

    const disabledAudit = extractAuditMetadata({
      jsonrpc: JSON_RPC_VERSION,
      id: ONE,
      method: MCP_METHOD_TOOLS_CALL,
      params: {
        name: TOOL_GIT_DIFF,
        arguments: { includeUntracked: false },
      },
    });
    expect(disabledAudit.summary).not.toContain("includeUntracked");

    const omittedAudit = extractAuditMetadata({
      jsonrpc: JSON_RPC_VERSION,
      id: ONE,
      method: MCP_METHOD_TOOLS_CALL,
      params: {
        name: TOOL_GIT_DIFF,
        arguments: {},
      },
    });
    expect(omittedAudit.summary).not.toContain("includeUntracked");
  }, GIT_TEST_TIMEOUT_MS);

  it("renders synthetic unified patches for multi-line, CRLF, empty, and no-newline untracked files in working-tree and baseRef modes", async () => {
    const ws = await makeWorkspace();
    await initGitRepo(ws.root);
    await writeWorkspaceFile(ws.root, "src/app.ts", "export const v = 1;\n");
    await runGit(ws.root, ["add", "src/app.ts"]);
    await runGit(ws.root, ["commit", "-m", "v1"]);

    await writeWorkspaceFile(ws.root, "src/app.ts", "export const v = 2;\n");
    await runGit(ws.root, ["add", "src/app.ts"]);
    await runGit(ws.root, ["commit", "-m", "v2"]);

    await writeWorkspaceFile(ws.root, "src/app.ts", "export const v = 3;\n");
    await writeWorkspaceFile(ws.root, "src/multi.ts", "line one\nline two\n");
    await writeWorkspaceFile(ws.root, "src/crlf.txt", "alpha\r\nbeta\r\n");
    await writeWorkspaceFile(ws.root, "src/empty.txt", "");
    await writeWorkspaceFile(ws.root, "docs/no-eof.txt", "single line");

    const fence = await createWorkspaceFence(ws.root);

    const wtDefault = await executeGitDiffTool(fence, {});
    expect(wtDefault.includeUntracked).toBeUndefined();
    expect(wtDefault.diff).not.toContain("new file mode 100644");
    expect(wtDefault.untrackedFiles).toEqual([
      "docs/no-eof.txt",
      "src/crlf.txt",
      "src/empty.txt",
      "src/multi.ts",
    ]);

    const wtFalse = await executeGitDiffTool(fence, { includeUntracked: false });
    expect(wtFalse.includeUntracked).toBeUndefined();
    expect(wtFalse.diff).not.toContain("new file mode 100644");

    const baseDefault = await executeGitDiffTool(fence, { baseRef: "HEAD~1" });
    expect(baseDefault.includeUntracked).toBeUndefined();
    expect(baseDefault.untrackedFiles).toBeUndefined();

    const wtPatch = await executeGitDiffTool(fence, { includeUntracked: true });
    expect(wtPatch.includeUntracked).toBe(true);
    expect(wtPatch.truncated).toBe(false);
    expect(wtPatch.byteLength).toBe(Buffer.byteLength(wtPatch.diff, UTF8_ENCODING));
    expect(wtPatch.untrackedFiles).toEqual([
      "docs/no-eof.txt",
      "src/crlf.txt",
      "src/empty.txt",
      "src/multi.ts",
    ]);
    expect(wtPatch.diff).toContain("+export const v = 3;");
    expect(wtPatch.diff).not.toContain("\n\ndiff --git ");
    expect(wtPatch.diff).toContain(
      [
        "diff --git a/src/multi.ts b/src/multi.ts",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/src/multi.ts",
        "@@ -0,0 +1,2 @@",
        "+line one",
        "+line two",
      ].join("\n"),
    );
    expect(wtPatch.diff).toContain(
      [
        "diff --git a/src/crlf.txt b/src/crlf.txt",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/src/crlf.txt",
        "@@ -0,0 +1,2 @@",
        "+alpha",
        "+beta",
      ].join("\n"),
    );
    expect(wtPatch.diff).toContain(
      [
        "diff --git a/src/empty.txt b/src/empty.txt",
        "new file mode 100644",
      ].join("\n"),
    );
    expect(wtPatch.diff).not.toContain("+++ b/src/empty.txt");
    expect(wtPatch.diff).toContain(
      [
        "diff --git a/docs/no-eof.txt b/docs/no-eof.txt",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/docs/no-eof.txt",
        "@@ -0,0 +1,1 @@",
        "+single line",
        "\\ No newline at end of file",
      ].join("\n"),
    );

    const basePatch = await executeGitDiffTool(fence, {
      baseRef: "HEAD~1",
      includeUntracked: true,
    });
    expect(basePatch.includeUntracked).toBe(true);
    expect(basePatch.baseRef).toBe("HEAD~1");
    expect(basePatch.diff).toContain("-export const v = 1;");
    expect(basePatch.diff).toContain("+export const v = 3;");
    expect(basePatch.diff).toContain("diff --git a/src/multi.ts b/src/multi.ts");
    expect(basePatch.untrackedFiles).toEqual([
      "docs/no-eof.txt",
      "src/crlf.txt",
      "src/empty.txt",
      "src/multi.ts",
    ]);
    expect(basePatch.byteLength).toBe(Buffer.byteLength(basePatch.diff, UTF8_ENCODING));

    const fileScoped = await executeGitDiffTool(fence, {
      includeUntracked: true,
      paths: ["docs/no-eof.txt"],
    });
    expect(fileScoped.untrackedFiles).toEqual(["docs/no-eof.txt"]);
    expect(fileScoped.diff).toContain("diff --git a/docs/no-eof.txt b/docs/no-eof.txt");
    expect(fileScoped.diff).not.toContain("src/app.ts");
    expect(fileScoped.diff).not.toContain("src/multi.ts");

    const dirScoped = await executeGitDiffTool(fence, {
      includeUntracked: true,
      paths: ["src"],
    });
    expect(dirScoped.untrackedFiles).toEqual([
      "src/crlf.txt",
      "src/empty.txt",
      "src/multi.ts",
    ]);
    expect(dirScoped.diff).toContain("src/app.ts");
    expect(dirScoped.diff).not.toContain("docs/no-eof.txt");
  }, GIT_TEST_TIMEOUT_MS);

  it("merges untracked entries into unified statOnly output across working-tree, untracked-only, and baseRef modes", async () => {
    const ws = await makeWorkspace();
    await initGitRepo(ws.root);
    await writeWorkspaceFile(ws.root, "src/app.ts", "one\n");
    await runGit(ws.root, ["add", "src/app.ts"]);
    await runGit(ws.root, ["commit", "-m", "v1"]);

    await writeWorkspaceFile(ws.root, "src/app.ts", "one\ntwo\n");
    await runGit(ws.root, ["add", "src/app.ts"]);
    await runGit(ws.root, ["commit", "-m", "v2"]);

    await writeWorkspaceFile(ws.root, "src/new.ts", "a\nb\nc\n");
    await writeWorkspaceFile(ws.root, "src/empty.txt", "");

    const fence = await createWorkspaceFence(ws.root);

    const untrackedOnlyStat = await executeGitDiffTool(fence, {
      statOnly: true,
      includeUntracked: true,
    });
    expect(untrackedOnlyStat.includeUntracked).toBe(true);
    expect(untrackedOnlyStat.statOnly).toBe(true);
    expect(untrackedOnlyStat.diff).toBe(
      [
        "src/empty.txt | +0 -0",
        "src/new.ts | +3 -0",
        "2 files changed, 3 insertions(+), 0 deletions(-)",
      ].join("\n"),
    );
    expect(untrackedOnlyStat.byteLength).toBe(
      Buffer.byteLength(untrackedOnlyStat.diff, UTF8_ENCODING),
    );

    await writeWorkspaceFile(ws.root, "src/app.ts", "changed\ntwo\nthree\n");

    const wtStat = await executeGitDiffTool(fence, {
      statOnly: true,
      includeUntracked: true,
    });
    expect(wtStat.diff).toBe(
      [
        "src/app.ts | +2 -1",
        "src/empty.txt | +0 -0",
        "src/new.ts | +3 -0",
        "3 files changed, 5 insertions(+), 1 deletion(-)",
      ].join("\n"),
    );
    expect(wtStat.untrackedFiles).toEqual(["src/empty.txt", "src/new.ts"]);

    const baseStat = await executeGitDiffTool(fence, {
      baseRef: "HEAD~1",
      statOnly: true,
      includeUntracked: true,
    });
    expect(baseStat.diff).toBe(
      [
        "src/app.ts | +3 -1",
        "src/empty.txt | +0 -0",
        "src/new.ts | +3 -0",
        "3 files changed, 6 insertions(+), 1 deletion(-)",
      ].join("\n"),
    );
  }, GIT_TEST_TIMEOUT_MS);

  it("enforces maxBytes truncation and MAX_GIT_DIFF_UNTRACKED_FILES cap", async () => {
    const ws = await makeWorkspace();
    await initGitRepo(ws.root);
    await writeWorkspaceFile(ws.root, "tracked.ts", "const a = 1;\n");
    await runGit(ws.root, ["add", "tracked.ts"]);
    await runGit(ws.root, ["commit", "-m", "init"]);

    await writeWorkspaceFile(ws.root, "tracked.ts", "const a = 2;\n");
    await writeWorkspaceFile(
      ws.root,
      "big-untracked.ts",
      ["const l1 = 1;", "const l2 = 2;", "const l3 = 3;", "const l4 = 4;"].join("\n"),
    );

    const fence = await createWorkspaceFence(ws.root);

    const boundedPatch = await executeGitDiffTool(fence, {
      includeUntracked: true,
      maxBytes: SMALL_PATCH_MAX_BYTES,
    });
    expect(boundedPatch.truncated).toBe(true);
    expect(boundedPatch.byteLength).toBeLessThanOrEqual(SMALL_PATCH_MAX_BYTES);
    expect(boundedPatch.byteLength).toBe(
      Buffer.byteLength(boundedPatch.diff, UTF8_ENCODING),
    );

    const boundedStat = await executeGitDiffTool(fence, {
      statOnly: true,
      includeUntracked: true,
      maxBytes: SMALL_STAT_MAX_BYTES,
    });
    expect(boundedStat.truncated).toBe(true);
    expect(boundedStat.byteLength).toBeLessThanOrEqual(SMALL_STAT_MAX_BYTES);
    expect(boundedStat.byteLength).toBe(
      Buffer.byteLength(boundedStat.diff, UTF8_ENCODING),
    );

    const capWs = await makeWorkspace();
    await initGitRepo(capWs.root);
    await writeWorkspaceFile(capWs.root, "init.txt", "ok\n");
    await runGit(capWs.root, ["add", "init.txt"]);
    await runGit(capWs.root, ["commit", "-m", "init"]);

    const totalUntracked = MAX_GIT_DIFF_UNTRACKED_FILES + ONE;
    for (let index = ZERO; index < totalUntracked; index += ONE) {
      const label = String(index).padStart(FILE_PAD_WIDTH, "0");
      await writeWorkspaceFile(capWs.root, `f-${label}.txt`, "x\n");
    }

    const capFence = await createWorkspaceFence(capWs.root);
    const cappedResult = await executeGitDiffTool(capFence, {
      includeUntracked: true,
    });
    expect(cappedResult.truncated).toBe(true);
    expect(cappedResult.untrackedFiles?.length).toBe(MAX_GIT_DIFF_UNTRACKED_FILES);
  }, GIT_TEST_TIMEOUT_MS);

  it("blocks gitignored, secret, binary, disguised NUL-byte, oversized, and symlink-escaped untracked files", async () => {
    const ws = await makeWorkspace();
    await initGitRepo(ws.root);
    await writeWorkspaceFile(
      ws.root,
      ".gitignore",
      ["ignored.txt", "ignored-dir/"].join("\n") + "\n",
    );
    await writeWorkspaceFile(ws.root, "tracked.ts", "export const ok = 1;\n");
    await runGit(ws.root, ["add", ".gitignore", "tracked.ts"]);
    await runGit(ws.root, ["commit", "-m", "init"]);

    await writeWorkspaceFile(ws.root, "safe.ts", "export const safe = true;\n");
    await writeWorkspaceFile(ws.root, "ignored.txt", "IGNORED_SECRET_VALUE\n");
    await writeWorkspaceFile(ws.root, "ignored-dir/hidden-ignored.txt", "IGNORED_DIR_SECRET\n");
    await writeWorkspaceFile(ws.root, ".env", "ENV_SECRET_VALUE=1\n");
    await writeWorkspaceFile(ws.root, "private.key", "PRIVATE_KEY_SECRET\n");
    await writeWorkspaceFile(ws.root, "credentials.json", '{"token":"CREDS_SECRET"}\n');
    await writeWorkspaceFile(ws.root, "logo.png", PNG_SIGNATURE_BYTES);
    await writeWorkspaceFile(ws.root, "disguised.txt", DISGUISED_BINARY_CONTENT);
    await writeWorkspaceFile(
      ws.root,
      "oversized.txt",
      "A".repeat(MAX_SCANNABLE_FILE_BYTES + ONE),
    );
    await writeWorkspaceFile(ws.root, "node_modules/hidden.txt", "NODE_MODULES_SECRET\n");
    await writeWorkspaceFile(ws.outsideRoot, "outside.txt", "OUTSIDE_ROOT_SECRET\n");

    await createDirEscapeLink(ws.outsideRoot, path.join(ws.root, "escaped-dir"));
    await createDirEscapeLink(
      path.join(ws.root, "node_modules"),
      path.join(ws.root, "alias-secret"),
    );
    await createDirEscapeLink(
      path.join(ws.root, "ignored-dir"),
      path.join(ws.root, "alias-ignored"),
    );

    const fence = await createWorkspaceFence(ws.root);
    const forbiddenTokens = [
      "IGNORED_SECRET_VALUE",
      "IGNORED_DIR_SECRET",
      "ENV_SECRET_VALUE",
      "PRIVATE_KEY_SECRET",
      "CREDS_SECRET",
      "binary-secret-payload",
      "NODE_MODULES_SECRET",
      "OUTSIDE_ROOT_SECRET",
      "ignored.txt",
      "ignored-dir",
      ".env",
      "private.key",
      "credentials.json",
      "logo.png",
      "disguised.txt",
      "oversized.txt",
      "escaped-dir",
      "alias-secret",
      "alias-ignored",
    ];

    for (const statOnly of [false, true]) {
      const result = await executeGitDiffTool(fence, {
        includeUntracked: true,
        statOnly,
      });
      expect(result.includeUntracked).toBe(true);
      expect(result.untrackedFiles).toEqual(["safe.ts"]);
      expect(result.excludedFiles).toBeGreaterThanOrEqual(EXPECTED_MIN_EXCLUDED_FILES);
      expect(result.diff).toContain(
        statOnly ? "safe.ts | +1 -0" : "+export const safe = true;",
      );
      for (const token of forbiddenTokens) {
        expect(result.diff).not.toContain(token);
      }
      expect(result.byteLength).toBe(Buffer.byteLength(result.diff, UTF8_ENCODING));
    }
  }, GIT_TEST_TIMEOUT_MS);
});
