import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import { GIT_DIFF_TIMEOUT_MS, MAX_GIT_REF_LENGTH, type GitDiffToolInput } from "@dirpeek/shared";
import {
  GIT_COMMAND,
  GIT_COMMIT_SUFFIX,
  GIT_CONFIG_DISABLE_FSMONITOR,
  GIT_DIFF_MAX_BUFFER_BYTES,
  GIT_ENV_DISABLED_VALUE,
  GIT_ENV_OPTIONAL_LOCKS,
  GIT_ENV_TERMINAL_PROMPT,
  GIT_FLAG_CONFIG,
  GIT_FLAG_NO_OPTIONAL_LOCKS,
  GIT_REF_CONTROL_CHAR_PATTERN,
  GIT_REF_OPTION_PREFIX,
  GIT_TRUE_OUTPUT,
  GIT_VERIFY_COMMIT_ARGS,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { InvalidParamsError, ToolExecutionError } from "../errors.js";

const execFileAsync = promisify(execFile);

export interface ReadOnlyGitInvocation {
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
}

export function buildReadOnlyGitInvocation(
  args: readonly string[],
  baseEnv: NodeJS.ProcessEnv = process.env,
): ReadOnlyGitInvocation {
  return {
    args: [
      GIT_FLAG_NO_OPTIONAL_LOCKS,
      GIT_FLAG_CONFIG,
      GIT_CONFIG_DISABLE_FSMONITOR,
      ...args,
    ],
    env: {
      ...baseEnv,
      [GIT_ENV_OPTIONAL_LOCKS]: GIT_ENV_DISABLED_VALUE,
      [GIT_ENV_TERMINAL_PROMPT]: GIT_ENV_DISABLED_VALUE,
    },
  };
}

export async function runGitCommand(
  cwd: string,
  args: readonly string[],
): Promise<string> {
  const invocation = buildReadOnlyGitInvocation(args);
  const result = await execFileAsync(GIT_COMMAND, [...invocation.args], {
    cwd,
    env: invocation.env,
    timeout: GIT_DIFF_TIMEOUT_MS,
    maxBuffer: GIT_DIFF_MAX_BUFFER_BYTES,
    encoding: UTF8_ENCODING,
    windowsHide: true,
  });
  return result.stdout;
}

export async function isInsideGitWorkTree(cwd: string): Promise<boolean> {
  try {
    const output = await runGitCommand(cwd, ["rev-parse", "--is-inside-work-tree"]);
    return output.trim() === GIT_TRUE_OUTPUT;
  } catch {
    return false;
  }
}

export async function resolveGitTopLevel(cwd: string): Promise<string | null> {
  try {
    const output = await runGitCommand(cwd, ["rev-parse", "--show-toplevel"]);
    const trimmed = output.trim();
    if (trimmed.length === ZERO) {
      return null;
    }
    return await fs.realpath(trimmed);
  } catch {
    return null;
  }
}

type RefField = "baseRef" | "commit";

export function validateGitBaseRefSyntax(ref: string, field: RefField = "baseRef"): void {
  if (typeof ref !== "string" || ref.trim().length === ZERO) {
    throw new InvalidParamsError(`${field} must not be empty or whitespace`);
  }
  if (GIT_REF_CONTROL_CHAR_PATTERN.test(ref)) {
    throw new InvalidParamsError(`${field} must not contain control or null characters`);
  }
  if (ref.trimStart().startsWith(GIT_REF_OPTION_PREFIX)) {
    throw new InvalidParamsError(`${field} must not start with '-'`);
  }
  if (ref.length > MAX_GIT_REF_LENGTH) {
    throw new InvalidParamsError(
      `${field} exceeds maximum length of ${MAX_GIT_REF_LENGTH} characters`,
    );
  }
}

export function validateGitDiffRefs({
  staged,
  baseRef,
  commit,
  includeUntracked,
}: GitDiffToolInput): void {
  if (commit !== undefined && (staged || baseRef !== undefined)) {
    throw new InvalidParamsError('Cannot combine "commit" with "staged"=true or "baseRef" in git_diff');
  }
  if (staged && baseRef !== undefined) {
    throw new InvalidParamsError('Cannot combine "staged"=true with "baseRef" in git_diff');
  }
  if (includeUntracked && (staged || commit !== undefined)) {
    throw new InvalidParamsError(
      'Cannot combine "includeUntracked"=true with "staged"=true or "commit" in git_diff',
    );
  }
  if (baseRef !== undefined) {
    validateGitBaseRefSyntax(baseRef);
  }
  if (commit !== undefined) {
    validateGitBaseRefSyntax(commit, "commit");
  }
}

export async function resolveGitCommitRef(cwd: string, ref: string, field: RefField): Promise<string> {
  try {
    const result = await runGitCommand(cwd, [
      ...GIT_VERIFY_COMMIT_ARGS,
      `${ref}${GIT_COMMIT_SUFFIX}`,
    ]);
    const hash = result.trim();
    if (/^[a-f0-9]+$/.test(hash)) {
      return hash;
    }
  } catch {
    throw new ToolExecutionError(`Invalid or unknown Git ${field}: ${ref}`);
  }
  throw new ToolExecutionError(`Invalid Git ${field} resolution`);
}

export async function assertGitCommitRefExists(cwd: string, baseRef: string): Promise<void> {
  await resolveGitCommitRef(cwd, baseRef, "baseRef");
}
