import fs from "node:fs/promises";
import path from "node:path";
import {
  BINARY_SNIFF_BYTES,
  MAX_GITIGNORE_FILE_BYTES,
} from "@dirpeek/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ONE, ZERO } from "../src/constants.js";
import { SecurityFenceError } from "../src/errors.js";
import { isBinaryBuffer } from "../src/security/binaryGuard.js";
import { createIgnoreFilter } from "../src/security/ignoreFilter.js";
import { createWorkspaceFence } from "../src/security/workspaceFence.js";
import {
  createDirEscapeLink,
  createTempWorkspace,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const workspaces: TempWorkspace[] = [];
const FOUR_BYTE_EMOJI = "🚀";
const FOUR_BYTE_EMOJI_LENGTH = 4;
const SPLIT_EMOJI_LEADING_BYTES = 2;
const EXTRA_ASCII_TAIL_BYTES = 16;
const OVERSIZED_GITIGNORE_EXTRA_BYTES = 16;
const TRUNCATED_UTF8_LEAD_BYTE = 0xf0;
const TRUNCATED_UTF8_CONT_BYTE = 0x9f;

afterEach(async () => {
  while (workspaces.length > 0) {
    const ws = workspaces.pop();
    if (ws !== undefined) {
      await ws.cleanup();
    }
  }
});

async function makeWorkspace(): Promise<TempWorkspace> {
  const ws = await createTempWorkspace("dirpeek-sec-");
  workspaces.push(ws);
  return ws;
}

describe("security fence", () => {
  it("rejects parent traversal, external absolute paths, and null bytes", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, "src/index.ts", "export const ok = 1;\n");
    await writeWorkspaceFile(ws.outsideRoot, "secret.txt", "outside\n");
    const fence = await createWorkspaceFence(ws.root);

    await expect(fence.resolveAllowedPath("../outside/secret.txt")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "PATH_TRAVERSAL",
    });

    await expect(fence.resolveAllowedPath("src/../../outside/secret.txt")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "PATH_TRAVERSAL",
    });

    const externalAbs = path.join(ws.outsideRoot, "secret.txt");
    await expect(fence.resolveAllowedPath(externalAbs)).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "PATH_TRAVERSAL",
    });

    await expect(fence.resolveAllowedPath("src/index.ts\0.txt")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "PATH_TRAVERSAL",
    });
  });

  it("blocks symlink and directory junction escapes outside workspace root", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.outsideRoot, "leak.txt", "secret-outside\n");
    const escapeLinkDir = path.join(ws.root, "escaped-dir");
    await createDirEscapeLink(ws.outsideRoot, escapeLinkDir);

    const linkStat = await fs.lstat(escapeLinkDir);
    expect(linkStat.isSymbolicLink()).toBe(true);

    const fence = await createWorkspaceFence(ws.root);

    let caughtError: unknown;
    try {
      await fence.resolveAllowedPath("escaped-dir/leak.txt");
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(SecurityFenceError);
    expect((caughtError as SecurityFenceError).code).toBe("SYMLINK_ESCAPE");

    await expect(fence.resolveAllowedPath("escaped-dir")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "SYMLINK_ESCAPE",
    });

    const visibleEntries = await fence.listAllowedDirectoryEntries(fence.canonicalRoot, "");
    expect(visibleEntries.map((entry) => entry.name)).not.toContain("escaped-dir");
  });

  it("blocks secret denylist files across depths and cannot be bypassed by gitignore negation", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, ".gitignore", "!.env\n!.env.production\n*.log\nbuild/\n");
    await writeWorkspaceFile(ws.root, ".env", "API_KEY=secret\n");
    await writeWorkspaceFile(ws.root, "nested/.env.production", "DB_PASS=secret\n");
    await writeWorkspaceFile(ws.root, "certs/private.key", "key\n");
    await writeWorkspaceFile(ws.root, "certs/cert.pem", "pem\n");
    await writeWorkspaceFile(ws.root, "certs/store.p12", "p12\n");
    await writeWorkspaceFile(ws.root, "certs/cert.pfx", "pfx\n");
    await writeWorkspaceFile(ws.root, "ssh/id_rsa", "rsa\n");
    await writeWorkspaceFile(ws.root, "ssh/id_ed25519", "ed25519\n");
    await writeWorkspaceFile(ws.root, "config/credentials.json", "{\"token\":\"x\"}\n");
    await writeWorkspaceFile(ws.root, ".git/config", "[core]\n");
    await writeWorkspaceFile(ws.root, "node_modules/pkg/index.js", "module.exports = 1;\n");
    await writeWorkspaceFile(ws.root, "app.log", "ignored-log\n");
    await writeWorkspaceFile(ws.root, "build/output.js", "ignored-build\n");
    await writeWorkspaceFile(ws.root, "nested/.gitignore", "local-ignored.txt\n");
    await writeWorkspaceFile(ws.root, "nested/local-ignored.txt", "hidden\n");
    await writeWorkspaceFile(ws.root, "nested/keep.txt", "allowed\n");

    const fence = await createWorkspaceFence(ws.root);

    const deniedSecretPaths = [
      ".env",
      "nested/.env.production",
      "certs/private.key",
      "certs/cert.pem",
      "certs/store.p12",
      "certs/cert.pfx",
      "ssh/id_rsa",
      "ssh/id_ed25519",
      "config/credentials.json",
      ".git/config",
      "node_modules/pkg/index.js",
    ];

    for (const secretPath of deniedSecretPaths) {
      await expect(fence.resolveAllowedPath(secretPath)).rejects.toMatchObject({
        name: "SecurityFenceError",
        code: "SECRET_DENIED",
      });
    }

    await expect(fence.resolveAllowedPath("app.log")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "IGNORED_PATH",
    });

    await expect(fence.resolveAllowedPath("build/output.js")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "IGNORED_PATH",
    });

    await expect(fence.resolveAllowedPath("nested/local-ignored.txt")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "IGNORED_PATH",
    });

    const allowed = await fence.resolveAllowedPath("nested/keep.txt");
    expect(allowed.relativePath).toBe("nested/keep.txt");
    expect(allowed.isFile).toBe(true);
  });

  it("rejects binary files by extension and by null-byte content sniffing", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, "assets/logo.png", Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    await writeWorkspaceFile(ws.root, "bin/tool.exe", "MZ");
    await writeWorkspaceFile(
      ws.root,
      "data/nullbytes.txt",
      Buffer.from([104, 101, 108, 108, 111, 0, 119, 111, 114, 108, 100]),
    );
    await writeWorkspaceFile(ws.root, "data/valid.txt", "hello utf8 text\n");

    const fence = await createWorkspaceFence(ws.root);

    await expect(fence.assertReadableTextFile("assets/logo.png")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "BINARY_FILE",
    });

    await expect(fence.assertReadableTextFile("bin/tool.exe")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "BINARY_FILE",
    });

    await expect(fence.assertReadableTextFile("data/nullbytes.txt")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "BINARY_FILE",
    });

    const valid = await fence.assertReadableTextFile("data/valid.txt");
    expect(valid.relativePath).toBe("data/valid.txt");
  });

  it("reloads root and nested gitignore changes live without allowing secret negation bypass", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.root, "notes.txt", "hello\n");
    await writeWorkspaceFile(ws.root, "temp.tmp", "temporary\n");
    await writeWorkspaceFile(ws.root, ".env", "API_SECRET=top-secret\n");
    await writeWorkspaceFile(ws.root, "sub/alpha.txt", "alpha\n");
    await writeWorkspaceFile(ws.root, "sub/beta.txt", "beta\n");

    const fence = await createWorkspaceFence(ws.root);

    const initialResolved = await fence.resolveAllowedPath("notes.txt");
    expect(initialResolved.relativePath).toBe("notes.txt");
    const initialRootNames = (
      await fence.listAllowedDirectoryEntries(fence.canonicalRoot, "")
    ).map((entry) => entry.name);
    expect(initialRootNames).toContain("notes.txt");
    expect(initialRootNames).toContain("temp.tmp");

    await writeWorkspaceFile(ws.root, ".gitignore", "notes.txt\n!.env\n");

    await expect(fence.resolveAllowedPath("notes.txt")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "IGNORED_PATH",
    });
    await expect(fence.resolveAllowedPath(".env")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "SECRET_DENIED",
    });
    const afterAddRootNames = (
      await fence.listAllowedDirectoryEntries(fence.canonicalRoot, "")
    ).map((entry) => entry.name);
    expect(afterAddRootNames).not.toContain("notes.txt");
    expect(afterAddRootNames).not.toContain(".env");
    expect(afterAddRootNames).toContain("temp.tmp");

    await writeWorkspaceFile(ws.root, ".gitignore", "temp.tmp\n!.env\n");

    const reAllowedNotes = await fence.resolveAllowedPath("notes.txt");
    expect(reAllowedNotes.relativePath).toBe("notes.txt");
    await expect(fence.resolveAllowedPath("temp.tmp")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "IGNORED_PATH",
    });
    await expect(fence.resolveAllowedPath(".env")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "SECRET_DENIED",
    });
    const afterEditRootNames = (
      await fence.listAllowedDirectoryEntries(fence.canonicalRoot, "")
    ).map((entry) => entry.name);
    expect(afterEditRootNames).toContain("notes.txt");
    expect(afterEditRootNames).not.toContain("temp.tmp");

    await writeWorkspaceFile(ws.root, "sub/.gitignore", "alpha.txt\n");
    await expect(fence.resolveAllowedPath("sub/alpha.txt")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "IGNORED_PATH",
    });
    const subDirPath = path.join(fence.canonicalRoot, "sub");
    const subNamesAfterAdd = (
      await fence.listAllowedDirectoryEntries(subDirPath, "sub")
    ).map((entry) => entry.name);
    expect(subNamesAfterAdd).not.toContain("alpha.txt");
    expect(subNamesAfterAdd).toContain("beta.txt");

    await fs.unlink(path.join(ws.root, ".gitignore"));
    await fs.unlink(path.join(ws.root, "sub/.gitignore"));

    const afterDeleteTemp = await fence.resolveAllowedPath("temp.tmp");
    expect(afterDeleteTemp.relativePath).toBe("temp.tmp");
    const afterDeleteAlpha = await fence.resolveAllowedPath("sub/alpha.txt");
    expect(afterDeleteAlpha.relativePath).toBe("sub/alpha.txt");
    await expect(fence.resolveAllowedPath(".env")).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "SECRET_DENIED",
    });
    const finalRootNames = (
      await fence.listAllowedDirectoryEntries(fence.canonicalRoot, "")
    ).map((entry) => entry.name);
    expect(finalRootNames).toContain("notes.txt");
    expect(finalRootNames).toContain("temp.tmp");
    expect(finalRootNames).not.toContain(".env");
  });

  it("rejects symlinked, parent-escaped, and oversized .gitignore files without following them", async () => {
    const ws = await makeWorkspace();
    await writeWorkspaceFile(ws.outsideRoot, ".gitignore", "outside-rule.txt\n");
    await writeWorkspaceFile(ws.root, "outside-rule.txt", "visible\n");

    const escapedDir = path.join(ws.root, "escaped-sub");
    await createDirEscapeLink(ws.outsideRoot, escapedDir);

    const canonicalRoot = await fs.realpath(ws.root);
    const ignoreFilter = createIgnoreFilter(canonicalRoot);
    expect(await ignoreFilter.isIgnored("escaped-sub/outside-rule.txt", false)).toBe(
      false,
    );

    const rootGitignorePath = path.join(canonicalRoot, ".gitignore");
    await writeWorkspaceFile(ws.root, ".gitignore", "outside-rule.txt\n");
    const originalLstat = fs.lstat.bind(fs);
    const lstatSpy = vi.spyOn(fs, "lstat").mockImplementation((async (
      targetPath: Parameters<typeof fs.lstat>[0],
      options?: Parameters<typeof fs.lstat>[1],
    ) => {
      const actual = await originalLstat(targetPath, options);
      if (String(targetPath) === rootGitignorePath) {
        return Object.assign(Object.create(Object.getPrototypeOf(actual)), actual, {
          isSymbolicLink: () => true,
          isFile: () => false,
        });
      }
      return actual;
    }) as typeof fs.lstat);
    try {
      const symlinkFilter = createIgnoreFilter(canonicalRoot);
      expect(await symlinkFilter.isIgnored("outside-rule.txt", false)).toBe(false);
    } finally {
      lstatSpy.mockRestore();
    }

    const oversizedLines = "ignored-line.txt\n".repeat(
      Math.ceil((MAX_GITIGNORE_FILE_BYTES + OVERSIZED_GITIGNORE_EXTRA_BYTES) / "ignored-line.txt\n".length),
    );
    await writeWorkspaceFile(ws.root, ".gitignore", oversizedLines);
    const oversizedFilter = createIgnoreFilter(canonicalRoot);
    expect(await oversizedFilter.isIgnored("ignored-line.txt", false)).toBe(false);
  });

  it("accepts valid 4-byte UTF-8 emoji ending at or split across byte 8192 while rejecting genuinely invalid UTF-8", async () => {
    const ws = await makeWorkspace();
    const fence = await createWorkspaceFence(ws.root);

    const exactBoundaryText = `${"a".repeat(BINARY_SNIFF_BYTES - FOUR_BYTE_EMOJI_LENGTH)}${FOUR_BYTE_EMOJI}`;
    const exactBoundaryBuf = Buffer.from(exactBoundaryText, "utf8");
    expect(exactBoundaryBuf.byteLength).toBe(BINARY_SNIFF_BYTES);
    expect(isBinaryBuffer(exactBoundaryBuf, false)).toBe(false);
    await writeWorkspaceFile(ws.root, "exact-8192-emoji.txt", exactBoundaryBuf);
    await expect(
      fence.assertReadableTextFile("exact-8192-emoji.txt"),
    ).resolves.toMatchObject({ relativePath: "exact-8192-emoji.txt" });

    const endingAt8192LargerBuf = Buffer.from(
      `${exactBoundaryText}${"b".repeat(EXTRA_ASCII_TAIL_BYTES)}`,
      "utf8",
    );
    expect(isBinaryBuffer(endingAt8192LargerBuf)).toBe(false);
    await writeWorkspaceFile(ws.root, "ending-at-8192-larger.txt", endingAt8192LargerBuf);
    await expect(
      fence.assertReadableTextFile("ending-at-8192-larger.txt"),
    ).resolves.toMatchObject({ relativePath: "ending-at-8192-larger.txt" });

    const splitAcross8192Buf = Buffer.from(
      `${"a".repeat(BINARY_SNIFF_BYTES - SPLIT_EMOJI_LEADING_BYTES)}${FOUR_BYTE_EMOJI}${"c".repeat(EXTRA_ASCII_TAIL_BYTES)}`,
      "utf8",
    );
    expect(isBinaryBuffer(splitAcross8192Buf)).toBe(false);
    await writeWorkspaceFile(ws.root, "split-8192-emoji.txt", splitAcross8192Buf);
    await expect(
      fence.assertReadableTextFile("split-8192-emoji.txt"),
    ).resolves.toMatchObject({ relativePath: "split-8192-emoji.txt" });

    const invalidTailBuf = Buffer.alloc(BINARY_SNIFF_BYTES, "a".charCodeAt(ZERO));
    invalidTailBuf[BINARY_SNIFF_BYTES - SPLIT_EMOJI_LEADING_BYTES] =
      TRUNCATED_UTF8_LEAD_BYTE;
    invalidTailBuf[BINARY_SNIFF_BYTES - ONE] = TRUNCATED_UTF8_CONT_BYTE;
    expect(isBinaryBuffer(invalidTailBuf, false)).toBe(true);
    await writeWorkspaceFile(ws.root, "truncated-eof.txt", invalidTailBuf);
    await expect(
      fence.assertReadableTextFile("truncated-eof.txt"),
    ).rejects.toMatchObject({
      name: "SecurityFenceError",
      code: "BINARY_FILE",
    });
  });
});
