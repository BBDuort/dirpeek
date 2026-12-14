import path from "node:path";
import { PassThrough } from "node:stream";
import { onTestFinished } from "vitest";
import {
  COMMAND_SERVE,
  CONFIG_FILE_NAME,
  ENV_VAR_CONFIG,
  SIGNAL_SIGTERM,
} from "../src/cli/constants.js";
import { runCli } from "../src/cli/run.js";
import type { CliRunDependencies } from "../src/cli/types.js";
import { ZERO } from "../src/constants.js";
import { createTempWorkspace } from "./helpers.js";

export function captureTerminal() {
  const stdin = Object.assign(new PassThrough(), {
    isRaw: false,
    setRawMode(mode: boolean) {
      this.isRaw = mode;
    },
  });
  stdin.pause();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let out = "";
  let err = "";
  stdout.on("data", (chunk: Buffer) => { out += chunk.toString(); });
  stderr.on("data", (chunk: Buffer) => { err += chunk.toString(); });
  return {
    io: { stdin, stdout, stderr, isInteractive: true },
    output: () => out,
    errors: () => err,
  };
}

export async function serveWorkspace() {
  const workspace = await createTempWorkspace("dirpeek-serve-");
  const configPath = path.join(workspace.outsideRoot, "private", CONFIG_FILE_NAME);
  const env = { [ENV_VAR_CONFIG]: configPath };
  const stops: (() => Promise<number>)[] = [];
  onTestFinished(async () => {
    await Promise.all(stops.map((stop) => stop()));
    await workspace.cleanup();
  });

  async function start(args: string[] = [], overrides: CliRunDependencies = {}) {
    const terminal = captureTerminal();
    let handler: ((signal: NodeJS.Signals) => void) | undefined;
    const urls: string[] = [];
    const ready = new Promise<void>((resolve) => {
      terminal.io.stdout.once("data", () => resolve());
    });
    const exit = runCli([COMMAND_SERVE, ...args], {
      cwd: workspace.root,
      env,
      io: terminal.io,
      copyToClipboard: async (url) => {
        urls.push(url);
        return { copied: true };
      },
      registerSignalHandlers: (callback) => {
        handler = callback;
        return () => { handler = undefined; };
      },
      ...overrides,
    });
    const stop = (signal: NodeJS.Signals = SIGNAL_SIGTERM) => {
      handler?.(signal);
      return exit;
    };
    stops.push(stop);
    await Promise.race([ready, exit]);
    return {
      ...terminal, urls, url: urls[ZERO] ?? "", stop, exit,
      subscribed: () => handler !== undefined,
    };
  }

  return { ...workspace, configPath, env, start };
}
