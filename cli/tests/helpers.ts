import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { GIT_COMMAND, UTF8_ENCODING } from "../src/constants.js";

const execFileAsync = promisify(execFile);

export interface TempWorkspace {
  root: string;
  outsideRoot: string;
  cleanup(): Promise<void>;
}

export async function createTempWorkspace(prefix: string): Promise<TempWorkspace> {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const root = path.join(baseDir, "workspace");
  const outsideRoot = path.join(baseDir, "outside");
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(outsideRoot, { recursive: true });

  return {
    root,
    outsideRoot,
    async cleanup(): Promise<void> {
      await fs.rm(baseDir, { recursive: true, force: true });
    },
  };
}

export async function writeWorkspaceFile(
  root: string,
  relativePath: string,
  content: string | Uint8Array,
): Promise<string> {
  const fullPath = path.join(root, relativePath);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  if (typeof content === "string") {
    await fs.writeFile(fullPath, content, UTF8_ENCODING);
  } else {
    await fs.writeFile(fullPath, content);
  }
  return fullPath;
}

export async function runGit(cwd: string, args: readonly string[]): Promise<string> {
  const result = await execFileAsync(GIT_COMMAND, [...args], {
    cwd,
    encoding: UTF8_ENCODING,
    windowsHide: true,
  });
  return result.stdout;
}

export async function initGitRepo(cwd: string): Promise<void> {
  await runGit(cwd, ["init"]);
  await runGit(cwd, ["config", "user.email", "dirpeek-test@example.com"]);
  await runGit(cwd, ["config", "user.name", "Dirpeek Test"]);
}

export async function createDirEscapeLink(
  targetDir: string,
  linkPath: string,
): Promise<void> {
  await fs.mkdir(path.dirname(linkPath), { recursive: true });
  const linkType = process.platform === "win32" ? "junction" : "dir";
  await fs.symlink(targetDir, linkPath, linkType);
}
