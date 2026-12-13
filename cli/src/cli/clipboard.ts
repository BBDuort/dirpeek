import { spawn } from "node:child_process";
import { UTF8_ENCODING } from "../constants.js";
import {
  CLI_EXIT_OK,
  PLATFORM_DARWIN,
  PLATFORM_WIN32,
} from "./constants.js";
import {
  CLIPBOARD_ARGS_XCLIP,
  CLIPBOARD_ARGS_XSEL,
  CLIPBOARD_CMD_DARWIN,
  CLIPBOARD_CMD_WIN32,
  CLIPBOARD_CMD_WL_COPY,
  CLIPBOARD_CMD_XCLIP,
  CLIPBOARD_CMD_XSEL,
  CLIPBOARD_TIMEOUT_MS,
  STDIO_IGNORE,
  STDIO_PIPE,
} from "./setupConstants.js";
import type { ClipboardCopyOptions, ClipboardCopyResult } from "./types.js";

export interface ClipboardCommandCandidate {
  readonly command: string;
  readonly args: readonly string[];
}

export type ClipboardCommandRunner = (
  candidate: ClipboardCommandCandidate,
  text: string,
  env: NodeJS.ProcessEnv,
) => Promise<boolean>;

export function getClipboardCandidates(
  platform: NodeJS.Platform,
): readonly ClipboardCommandCandidate[] {
  if (platform === PLATFORM_WIN32) {
    return [{ command: CLIPBOARD_CMD_WIN32, args: [] }];
  }
  if (platform === PLATFORM_DARWIN) {
    return [{ command: CLIPBOARD_CMD_DARWIN, args: [] }];
  }
  return [
    { command: CLIPBOARD_CMD_WL_COPY, args: [] },
    { command: CLIPBOARD_CMD_XCLIP, args: CLIPBOARD_ARGS_XCLIP },
    { command: CLIPBOARD_CMD_XSEL, args: CLIPBOARD_ARGS_XSEL },
  ];
}

function runClipboardCommand(
  candidate: ClipboardCommandCandidate,
  text: string,
  env: NodeJS.ProcessEnv,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (copied: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(copied);
    };

    const child = spawn(candidate.command, [...candidate.args], {
      env,
      shell: false,
      stdio: [STDIO_PIPE, STDIO_IGNORE, STDIO_IGNORE],
    });

    const timer = setTimeout(() => {
      child.kill();
      finish(false);
    }, CLIPBOARD_TIMEOUT_MS);

    child.once("error", () => {
      finish(false);
    });

    child.once("close", (code) => {
      finish(code === CLI_EXIT_OK);
    });

    if (child.stdin !== null) {
      child.stdin.on("error", () => undefined);
      child.stdin.end(text, UTF8_ENCODING);
    } else {
      finish(false);
    }
  });
}

export async function copyTextToClipboard(
  text: string,
  options: ClipboardCopyOptions = {},
  runner: ClipboardCommandRunner = runClipboardCommand,
): Promise<ClipboardCopyResult> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const candidates = getClipboardCandidates(platform);

  for (const candidate of candidates) {
    const ok = await runner(candidate, text, env);
    if (ok) {
      return { copied: true };
    }
  }

  return { copied: false };
}
