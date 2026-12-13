import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import { GIT_DIFF_TIMEOUT_MS, MAX_GIT_REF_LENGTH } from "@dirpeek/shared";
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

export function validateGitBaseRefSyntax(baseRef: string): void {
  if (baseRef.trim().length === ZERO) {
    throw new InvalidParamsError("baseRef must not be empty or whitespace");
  }
  if (GIT_REF_CONTROL_CHAR_PATTERN.test(baseRef)) {
    throw new InvalidParamsError(
      "baseRef must not contain control or null characters",
    );
  }
  if (
    baseRef.startsWith(GIT_REF_OPTION_PREFIX) ||
    baseRef.trimStart().startsWith(GIT_REF_OPTION_PREFIX)
  ) {
    throw new InvalidParamsError("baseRef must not start with '-'");
  }
  if (baseRef.length > MAX_GIT_REF_LENGTH) {
    throw new InvalidParamsError(
      `baseRef exceeds maximum length of ${MAX_GIT_REF_LENGTH} characters`,
    );
  }
}

export async function assertGitCommitRefExists(
  cwd: string,
  baseRef: string,
): Promise<void> {
  try {
    await runGitCommand(cwd, [
      "rev-parse",
      "--verify",
      "--end-of-options",
      `${baseRef}${GIT_COMMIT_SUFFIX}`,
    ]);
  } catch {
    throw new ToolExecutionError(`Invalid or unknown Git baseRef: ${baseRef}`);
  }
}
