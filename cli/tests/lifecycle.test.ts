import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_OK,
  HTTP_STATUS_SERVICE_UNAVAILABLE,
  HTTP_STATUS_UNAUTHORIZED,
  RELAY_SECRET_ENV_VAR,
  WS_CLOSE_REASON_REPLACED,
  WS_CLOSE_REPLACED_BY_NEW_SESSION,
} from "@dirpeek/shared";
import { parseCliArgs } from "../src/cli/args.js";
import { loadStoredConfig, saveStoredConfig } from "../src/cli/config.js";
import {
  BRACKETED_PASTE_END,
  BRACKETED_PASTE_START,
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  COMMAND_PERMA,
  COMMAND_SETUP,
  CONFIG_FILE_NAME,
  ENV_VAR_CONFIG,
  ENV_VAR_RELAY_DIR,
  FLAG_HELP_LONG,
  FLAG_HELP_SHORT,
  FLAG_UPDATE,
  FLAG_YES_LONG,
  FLAG_YES_SHORT,
  HOTKEY_COPY_LOWER,
  HOTKEY_CTRL_C,
  HOTKEY_REVEAL_LOWER,
  PERMA_SETUP_CHOICE_CREATE,
  PLATFORM_LINUX,
  STATUS_LABEL_COPY,
  STATUS_LABEL_REVEAL,
  SUBCOMMAND_ROTATE,
  SUBCOMMAND_UPDATE,
} from "../src/cli/constants.js";
import { CliConfigError, CliUsageError } from "../src/cli/errors.js";
import { runCli } from "../src/cli/run.js";
import {
  attachSessionHotkeys,
  type RawModeCapableStream,
} from "../src/cli/sessionHotkeys.js";
import {
  RELAY_WORKER_NAME,
  WRANGLER_CONFIG_FILE_NAME,
  WRANGLER_SUBCOMMAND_DEPLOY,
  WRANGLER_SUBCOMMAND_LOGIN,
  WRANGLER_SUBCOMMAND_PUT,
  WRANGLER_SUBCOMMAND_SECRET,
  WRANGLER_SUBCOMMAND_WHOAMI,
} from "../src/cli/setupConstants.js";
import type {
  CliIo,
  FetchFunction,
  RelayClientFactory,
  WranglerRunOptions,
  WranglerRunner,
} from "../src/cli/types.js";
import { NEWLINE_CHAR, ONE, UTF8_ENCODING, ZERO } from "../src/constants.js";
import type { RelayClientOptions } from "../src/relay/types.js";
import { buildRelayWebSocketUrl } from "../src/relay/url.js";
import {
  ARCH_X64,
  ENV_VAR_CLOUDFLARED_PATH,
} from "../src/temp/cloudflaredConstants.js";
import {
  ensureCloudflared,
  resolveManagedCloudflaredPath,
} from "../src/temp/cloudflaredInstaller.js";
import { createTempWorkspace, type TempWorkspace } from "./helpers.js";

const SAMPLE_RELAY_URL = "https://dirpeek-relay.lifecycle-dev.workers.dev";
const OLD_SECRET =
  "1111111111111111111111111111111111111111111111111111111111111111";
const ROTATED_SECRET =
  "2222222222222222222222222222222222222222222222222222222222222222";
const SPECIAL_ROTATED_SECRET = "rot+secret/with=chars&value";
const SAMPLE_ACCOUNT_ID = "11111111111111111111111111111111";
const WRONG_ACCOUNT_ID = "99999999999999999999999999999999";
const TWO = 2;
const THREE = 3;
const ZERO_MS = 0;
const WAIT_TIMEOUT_MS = 3000;
const POLL_INTERVAL_MS = 10;

interface CapturedIo {
  readonly io: CliIo;
  readonly stdin: PassThrough;
  readonly rawModeHistory: boolean[];
  getStdout(): string;
  getStderr(): string;
}

const tempDirs: string[] = [];
const tempWorkspaces: TempWorkspace[] = [];

function createCapturedIo(isInteractive: boolean = true): CapturedIo {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const rawModeHistory: boolean[] = [];

  const rawStdin = stdin as unknown as RawModeCapableStream;
  rawStdin.isRaw = false;
  rawStdin.setRawMode = (mode: boolean): void => {
    rawStdin.isRaw = mode;
    rawModeHistory.push(mode);
  };

  stdout.on("data", (chunk: Buffer | string) => {
    stdoutChunks.push(chunk.toString());
  });
  stderr.on("data", (chunk: Buffer | string) => {
    stderrChunks.push(chunk.toString());
  });

  return {
    io: { stdin, stdout, stderr, isInteractive },
    stdin,
    rawModeHistory,
    getStdout(): string {
      return stdoutChunks.join("");
    },
    getStderr(): string {
      return stderrChunks.join("");
    },
  };
}

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dirpeek-lifecycle-"));
  tempDirs.push(dir);
  return dir;
}

async function makeFakeRelayDir(): Promise<string> {
  const dir = await makeTempDir();
  await fs.writeFile(
    path.join(dir, WRANGLER_CONFIG_FILE_NAME),
    `name = "${RELAY_WORKER_NAME}"\n`,
    UTF8_ENCODING,
  );
  return dir;
}

async function makeWorkspace(): Promise<TempWorkspace> {
  const ws = await createTempWorkspace("dirpeek-lifecycle-ws-");
  tempWorkspaces.push(ws);
  return ws;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number = WAIT_TIMEOUT_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error("Timed out waiting for condition");
    }
    await delay(POLL_INTERVAL_MS);
  }
}

function createHealthyFetch(): FetchFunction {
  return (async () =>
    new Response(JSON.stringify({ ok: true }), {
      status: HTTP_STATUS_OK,
      headers: { "Content-Type": "application/json" },
    })) as unknown as FetchFunction;
}

afterEach(async () => {
  while (tempDirs.length > ZERO) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
  while (tempWorkspaces.length > ZERO) {
    const ws = tempWorkspaces.pop();
    if (ws !== undefined) {
      await ws.cleanup();
    }
  }
});

describe("Milestone 6C argument parsing and help texts", () => {
  it("parses perma update, perma rotate, setup --update, and rejects invalid flags/args", () => {
    expect(parseCliArgs([COMMAND_PERMA, SUBCOMMAND_UPDATE])).toEqual({
      kind: "perma_update",
    });
    expect(parseCliArgs([COMMAND_PERMA, SUBCOMMAND_UPDATE, FLAG_HELP_LONG])).toEqual({
      kind: "perma_update_help",
    });
    expect(parseCliArgs([COMMAND_PERMA, SUBCOMMAND_UPDATE, FLAG_HELP_SHORT])).toEqual({
      kind: "perma_update_help",
    });

    expect(parseCliArgs([COMMAND_PERMA, SUBCOMMAND_ROTATE])).toEqual({
      kind: "perma_rotate",
      yes: false,
    });
    expect(parseCliArgs([COMMAND_PERMA, SUBCOMMAND_ROTATE, FLAG_YES_LONG])).toEqual({
      kind: "perma_rotate",
      yes: true,
    });
    expect(parseCliArgs([COMMAND_PERMA, SUBCOMMAND_ROTATE, FLAG_YES_SHORT])).toEqual({
      kind: "perma_rotate",
      yes: true,
    });
    expect(parseCliArgs([COMMAND_PERMA, SUBCOMMAND_ROTATE, FLAG_HELP_LONG])).toEqual({
      kind: "perma_rotate_help",
    });
    expect(parseCliArgs([COMMAND_PERMA, SUBCOMMAND_ROTATE, FLAG_HELP_SHORT])).toEqual({
      kind: "perma_rotate_help",
    });

    expect(parseCliArgs([COMMAND_SETUP])).toEqual({
      kind: "setup",
      update: false,
    });
    expect(parseCliArgs([COMMAND_SETUP, FLAG_UPDATE])).toEqual({
      kind: "setup",
      update: true,
    });
    expect(parseCliArgs([COMMAND_SETUP, FLAG_UPDATE, FLAG_HELP_LONG])).toEqual({
      kind: "setup_help",
    });

    expect(() =>
      parseCliArgs([COMMAND_PERMA, SUBCOMMAND_UPDATE, FLAG_YES_LONG]),
    ).toThrow(CliUsageError);
    expect(() =>
      parseCliArgs([COMMAND_PERMA, SUBCOMMAND_UPDATE, "extra"]),
    ).toThrow(CliUsageError);
    expect(() =>
      parseCliArgs([COMMAND_PERMA, SUBCOMMAND_ROTATE, "--bad"]),
    ).toThrow(CliUsageError);
    expect(() =>
      parseCliArgs([COMMAND_PERMA, SUBCOMMAND_ROTATE, "extra"]),
    ).toThrow(CliUsageError);
    expect(() => parseCliArgs([COMMAND_SETUP, "--bad"])).toThrow(CliUsageError);
  });

  it("includes lifecycle subcommands in menu and help output", async () => {
    const captured = createCapturedIo(false);
    expect(await runCli([], { io: captured.io })).toBe(CLI_EXIT_OK);
    expect(captured.getStdout()).toContain("dirpeek perma update");
    expect(captured.getStdout()).toContain("dirpeek perma rotate");
    expect(captured.getStdout()).toContain("dirpeek setup [--update]");

    const updateHelpIo = createCapturedIo(false);
    expect(
      await runCli([COMMAND_PERMA, SUBCOMMAND_UPDATE, FLAG_HELP_LONG], {
        io: updateHelpIo.io,
      }),
    ).toBe(CLI_EXIT_OK);
    expect(updateHelpIo.getStdout()).toContain("dirpeek perma update");

    const rotateHelpIo = createCapturedIo(false);
    expect(
      await runCli([COMMAND_PERMA, SUBCOMMAND_ROTATE, FLAG_HELP_LONG], {
        io: rotateHelpIo.io,
      }),
    ).toBe(CLI_EXIT_OK);
    expect(rotateHelpIo.getStdout()).toContain("dirpeek perma rotate");

    const setupHelpIo = createCapturedIo(false);
    expect(
      await runCli([COMMAND_SETUP, FLAG_HELP_LONG], {
        io: setupHelpIo.io,
      }),
    ).toBe(CLI_EXIT_OK);
    expect(setupHelpIo.getStdout()).toContain(FLAG_UPDATE);
  });
});

describe("dirpeek perma update", () => {
  it("redeploys relay Worker in-place without modifying DIRPEEK_SECRET or config.json", async () => {
    const dir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const configPath = path.join(dir, CONFIG_FILE_NAME);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: OLD_SECRET,
    });
    const configBefore = await fs.readFile(configPath, UTF8_ENCODING);

    const wranglerCalls: WranglerRunOptions[] = [];
    const fakeWrangler: WranglerRunner = async (options) => {
      wranglerCalls.push(options);
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
        return {
          exitCode: CLI_EXIT_OK,
          stdout: "You are logged in with an OAuth Token.",
          stderr: "",
        };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_DEPLOY) {
        return {
          exitCode: CLI_EXIT_OK,
          stdout: `Deployed ${SAMPLE_RELAY_URL}`,
          stderr: "",
        };
      }
      throw new Error(`Unexpected wrangler call: ${options.args.join(" ")}`);
    };

    const captured = createCapturedIo(true);
    const exitCode = await runCli([COMMAND_PERMA, SUBCOMMAND_UPDATE], {
      io: captured.io,
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      runWrangler: fakeWrangler,
      fetchImpl: createHealthyFetch(),
      sleep: async () => delay(ZERO_MS),
    });

    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(wranglerCalls.map((call) => call.args[ZERO])).toEqual([
      WRANGLER_SUBCOMMAND_WHOAMI,
      WRANGLER_SUBCOMMAND_DEPLOY,
    ]);
    expect(wranglerCalls[ONE]?.cwd).toBe(relayDir);
    expect(wranglerCalls[ONE]?.mode).toBe("stream_capture");
    expect(await fs.readFile(configPath, UTF8_ENCODING)).toBe(configBefore);
    expect(captured.getStdout()).toContain("updated in-place");
    expect(captured.getStdout()).toContain("/mcp/<DIRPEEK_SECRET>");
    expect(captured.getStdout()).not.toContain(OLD_SECRET);
  });

  it("recovers expired Cloudflare auth interactively via wrangler login", async () => {
    const dir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const configPath = path.join(dir, CONFIG_FILE_NAME);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: OLD_SECRET,
    });

    const wranglerCalls: WranglerRunOptions[] = [];
    const fakeWrangler: WranglerRunner = async (options) => {
      wranglerCalls.push(options);
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
        return {
          exitCode: CLI_EXIT_ERROR,
          stdout: "You are not authenticated.",
          stderr: "",
        };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_LOGIN) {
        return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_DEPLOY) {
        return { exitCode: CLI_EXIT_OK, stdout: SAMPLE_RELAY_URL, stderr: "" };
      }
      throw new Error(`Unexpected wrangler call: ${options.args.join(" ")}`);
    };

    const captured = createCapturedIo(true);
    const exitCode = await runCli([COMMAND_PERMA, SUBCOMMAND_UPDATE], {
      io: captured.io,
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      runWrangler: fakeWrangler,
      fetchImpl: createHealthyFetch(),
      sleep: async () => delay(ZERO_MS),
    });

    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(wranglerCalls.map((call) => call.args[ZERO])).toEqual([
      WRANGLER_SUBCOMMAND_WHOAMI,
      WRANGLER_SUBCOMMAND_LOGIN,
      WRANGLER_SUBCOMMAND_DEPLOY,
    ]);
    expect(wranglerCalls[ONE]?.mode).toBe("interactive");
  });

  it("fails fast non-interactively when unauthenticated or when config is missing", async () => {
    const dir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const missingConfigPath = path.join(dir, "missing.json");

    const missingIo = createCapturedIo(false);
    const missingCode = await runCli([COMMAND_PERMA, SUBCOMMAND_UPDATE], {
      io: missingIo.io,
      env: {
        [ENV_VAR_CONFIG]: missingConfigPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
    });
    expect(missingCode).toBe(CLI_EXIT_ERROR);
    expect(missingIo.getStderr()).toContain("dirpeek perma");

    const configPath = path.join(dir, CONFIG_FILE_NAME);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: OLD_SECRET,
    });

    const unauthIo = createCapturedIo(false);
    const unauthCode = await runCli([COMMAND_PERMA, SUBCOMMAND_UPDATE], {
      io: unauthIo.io,
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      runWrangler: async () => ({
        exitCode: CLI_EXIT_ERROR,
        stdout: "You are not authenticated.",
        stderr: "",
      }),
    });
    expect(unauthCode).toBe(CLI_EXIT_ERROR);
    expect(unauthIo.getStderr()).toContain("non-interactive");
    expect(unauthIo.getStderr()).toContain("dirpeek perma update");
  });

  it("refuses custom or mismatched Worker targets and Cloudflare account mismatches without deploying", async () => {
    const dir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    let deployCalled = false;

    const customConfigPath = path.join(dir, "custom.json");
    await saveStoredConfig(customConfigPath, {
      relayUrl: "https://other-worker.lifecycle-dev.workers.dev",
      secret: OLD_SECRET,
    });
    const customIo = createCapturedIo(false);
    const customCode = await runCli([COMMAND_PERMA, SUBCOMMAND_UPDATE], {
      io: customIo.io,
      env: {
        [ENV_VAR_CONFIG]: customConfigPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      runWrangler: async () => {
        deployCalled = true;
        return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
      },
    });
    expect(customCode).toBe(CLI_EXIT_ERROR);
    expect(deployCalled).toBe(false);
    expect(customIo.getStderr()).toContain(RELAY_WORKER_NAME);

    const accountConfigPath = path.join(dir, "account.json");
    await saveStoredConfig(accountConfigPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: OLD_SECRET,
      workerName: RELAY_WORKER_NAME,
      accountId: SAMPLE_ACCOUNT_ID,
    });
    const mismatchIo = createCapturedIo(false);
    const mismatchCode = await runCli([COMMAND_PERMA, SUBCOMMAND_UPDATE], {
      io: mismatchIo.io,
      env: {
        [ENV_VAR_CONFIG]: accountConfigPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      runWrangler: async (options) => {
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
          return {
            exitCode: CLI_EXIT_OK,
            stdout: `│ Wrong │ ${WRONG_ACCOUNT_ID} │`,
            stderr: "",
          };
        }
        deployCalled = true;
        return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
      },
    });
    expect(mismatchCode).toBe(CLI_EXIT_ERROR);
    expect(deployCalled).toBe(false);
    expect(mismatchIo.getStderr()).toContain("does not match");
  });
});

describe("dirpeek perma rotate", () => {
  it("cancels cleanly when interactive confirmation is declined and requires --yes non-interactively", async () => {
    const dir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const configPath = path.join(dir, CONFIG_FILE_NAME);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: OLD_SECRET,
    });

    let wranglerCalled = false;
    const cancelIo = createCapturedIo(true);
    const cancelCode = await runCli([COMMAND_PERMA, SUBCOMMAND_ROTATE], {
      io: cancelIo.io,
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      confirmRotate: async () => false,
      runWrangler: async () => {
        wranglerCalled = true;
        return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
      },
    });
    expect(cancelCode).toBe(CLI_EXIT_OK);
    expect(wranglerCalled).toBe(false);
    expect(cancelIo.getStdout()).toContain("cancelled");
    expect((await loadStoredConfig(configPath))?.secret).toBe(OLD_SECRET);

    const nonInteractiveIo = createCapturedIo(false);
    const nonInteractiveCode = await runCli([COMMAND_PERMA, SUBCOMMAND_ROTATE], {
      io: nonInteractiveIo.io,
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
    });
    expect(nonInteractiveCode).toBe(CLI_EXIT_ERROR);
    expect(nonInteractiveIo.getStderr()).toContain("--yes");
  });

  it("rotates DIRPEEK_SECRET via stdin, saves config.json atomically, copies new URL, masks stdout, and warns on env override", async () => {
    const dir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const configPath = path.join(dir, CONFIG_FILE_NAME);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: OLD_SECRET,
    });

    const wranglerCalls: WranglerRunOptions[] = [];
    const fakeWrangler: WranglerRunner = async (options) => {
      wranglerCalls.push(options);
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
        return {
          exitCode: CLI_EXIT_ERROR,
          stdout: "You are not authenticated.",
          stderr: "",
        };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_LOGIN) {
        return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_SECRET) {
        return { exitCode: CLI_EXIT_OK, stdout: "Success", stderr: "" };
      }
      throw new Error(`Unexpected wrangler call: ${options.args.join(" ")}`);
    };

    const copiedUrls: string[] = [];
    const captured = createCapturedIo(true);
    const exitCode = await runCli([COMMAND_PERMA, SUBCOMMAND_ROTATE], {
      io: captured.io,
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
        [RELAY_SECRET_ENV_VAR]: OLD_SECRET,
      },
      confirmRotate: async () => true,
      runWrangler: fakeWrangler,
      generateSecret: () => ROTATED_SECRET,
      copyToClipboard: async (text) => {
        copiedUrls.push(text);
        return { copied: true };
      },
    });

    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(wranglerCalls.length).toBe(THREE);
    expect(wranglerCalls[TWO]?.args).toEqual([
      WRANGLER_SUBCOMMAND_SECRET,
      WRANGLER_SUBCOMMAND_PUT,
      RELAY_SECRET_ENV_VAR,
    ]);
    expect(wranglerCalls[TWO]?.stdinInput).toBe(`${ROTATED_SECRET}${NEWLINE_CHAR}`);
    expect(wranglerCalls[TWO]?.cwd).toBe(relayDir);

    const saved = await loadStoredConfig(configPath);
    expect(saved?.secret).toBe(ROTATED_SECRET);
    expect(saved?.relayUrl).toBe(SAMPLE_RELAY_URL);

    expect(copiedUrls).toEqual([`${SAMPLE_RELAY_URL}/mcp/${ROTATED_SECRET}`]);
    const stdout = captured.getStdout();
    expect(stdout).toContain("rotated");
    expect(stdout).toContain("revoked");
    expect(stdout).toContain(RELAY_SECRET_ENV_VAR);
    expect(stdout).not.toContain(ROTATED_SECRET);
    expect(stdout).not.toContain(OLD_SECRET);
  });

  it("supports --yes non-interactively and redacts raw and URL-encoded secrets on upload error", async () => {
    const dir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const configPath = path.join(dir, CONFIG_FILE_NAME);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: OLD_SECRET,
    });

    const encodedSecret = encodeURIComponent(SPECIAL_ROTATED_SECRET);
    const captured = createCapturedIo(false);
    const exitCode = await runCli(
      [COMMAND_PERMA, SUBCOMMAND_ROTATE, FLAG_YES_LONG],
      {
        io: captured.io,
        env: {
          [ENV_VAR_CONFIG]: configPath,
          [ENV_VAR_RELAY_DIR]: relayDir,
        },
        generateSecret: () => SPECIAL_ROTATED_SECRET,
        runWrangler: async (options) => {
          if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
            return {
              exitCode: CLI_EXIT_OK,
              stdout: "You are logged in with an API Token.",
              stderr: "",
            };
          }
          return {
            exitCode: CLI_EXIT_ERROR,
            stdout: "",
            stderr: `Failed uploading ${SPECIAL_ROTATED_SECRET} and ${encodedSecret}`,
          };
        },
      },
    );

    expect(exitCode).toBe(CLI_EXIT_ERROR);
    expect(captured.getStderr()).not.toContain(SPECIAL_ROTATED_SECRET);
    expect(captured.getStderr()).not.toContain(encodedSecret);
    expect((await loadStoredConfig(configPath))?.secret).toBe(OLD_SECRET);
  });

  it("refuses target or account mismatch on rotate and preserves stored metadata on successful rotate", async () => {
    const dir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const configPath = path.join(dir, CONFIG_FILE_NAME);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: OLD_SECRET,
      workerName: RELAY_WORKER_NAME,
      accountId: SAMPLE_ACCOUNT_ID,
    });

    let secretPutCalled = false;
    const wrongAccountIo = createCapturedIo(false);
    const wrongAccountCode = await runCli(
      [COMMAND_PERMA, SUBCOMMAND_ROTATE, FLAG_YES_LONG],
      {
        io: wrongAccountIo.io,
        env: {
          [ENV_VAR_CONFIG]: configPath,
          [ENV_VAR_RELAY_DIR]: relayDir,
        },
        runWrangler: async (options) => {
          if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
            return {
              exitCode: CLI_EXIT_OK,
              stdout: `│ Wrong │ ${WRONG_ACCOUNT_ID} │`,
              stderr: "",
            };
          }
          secretPutCalled = true;
          return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
        },
      },
    );
    expect(wrongAccountCode).toBe(CLI_EXIT_ERROR);
    expect(secretPutCalled).toBe(false);
    expect(wrongAccountIo.getStderr()).toContain("does not match");
    expect((await loadStoredConfig(configPath))?.secret).toBe(OLD_SECRET);

    const matchingIo = createCapturedIo(false);
    const matchingCode = await runCli(
      [COMMAND_PERMA, SUBCOMMAND_ROTATE, FLAG_YES_LONG],
      {
        io: matchingIo.io,
        env: {
          [ENV_VAR_CONFIG]: configPath,
          [ENV_VAR_RELAY_DIR]: relayDir,
        },
        generateSecret: () => ROTATED_SECRET,
        copyToClipboard: async () => ({ copied: true }),
        runWrangler: async (options) => {
          if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
            return {
              exitCode: CLI_EXIT_OK,
              stdout: `│ Right │ ${SAMPLE_ACCOUNT_ID} │`,
              stderr: "",
            };
          }
          return { exitCode: CLI_EXIT_OK, stdout: "ok", stderr: "" };
        },
      },
    );
    expect(matchingCode).toBe(CLI_EXIT_OK);
    expect(await loadStoredConfig(configPath)).toEqual({
      relayUrl: SAMPLE_RELAY_URL,
      secret: ROTATED_SECRET,
      workerName: RELAY_WORKER_NAME,
      accountId: SAMPLE_ACCOUNT_ID,
    });
  });
});

describe("dirpeek setup --update and cloudflared forceUpdate", () => {
  it("re-downloads atomically over an existing managed binary, preserves it on failure, and rejects DIRPEEK_CLOUDFLARED_PATH", async () => {
    const configDir = await makeTempDir();
    const managedPath = resolveManagedCloudflaredPath({
      configDir,
      platform: PLATFORM_LINUX,
    });
    await fs.mkdir(path.dirname(managedPath), { recursive: true });
    await fs.writeFile(managedPath, "old-cloudflared-v1", UTF8_ENCODING);

    const existingFetch: FetchFunction = (async () =>
      new Response("new-cloudflared-v2", {
        status: HTTP_STATUS_OK,
      })) as unknown as FetchFunction;

    const updatedIo = createCapturedIo(false);
    const updateCode = await runCli([COMMAND_SETUP, FLAG_UPDATE], {
      io: updatedIo.io,
      platform: PLATFORM_LINUX,
      arch: ARCH_X64,
      homeDir: configDir,
      env: { XDG_CONFIG_HOME: configDir },
      fetchImpl: existingFetch,
    });
    expect(updateCode).toBe(CLI_EXIT_OK);
    const installedPath = resolveManagedCloudflaredPath({
      platform: PLATFORM_LINUX,
      homeDir: configDir,
      env: { XDG_CONFIG_HOME: configDir },
    });
    expect(await fs.readFile(installedPath, UTF8_ENCODING)).toBe("new-cloudflared-v2");
    expect(updatedIo.getStdout()).toContain("setup --update complete");

    const failingFetch: FetchFunction = (async () =>
      new Response("unavailable", {
        status: HTTP_STATUS_SERVICE_UNAVAILABLE,
      })) as unknown as FetchFunction;

    await expect(
      ensureCloudflared({
        configDir,
        platform: PLATFORM_LINUX,
        arch: ARCH_X64,
        forceUpdate: true,
        fetchImpl: failingFetch,
        probeSystemPath: async () => true,
      }),
    ).rejects.toBeInstanceOf(CliConfigError);
    expect(await fs.readFile(managedPath, UTF8_ENCODING)).toBe("old-cloudflared-v1");

    const customBinaryPath = path.join(configDir, "custom-cloudflared");
    await fs.writeFile(customBinaryPath, "custom-bin", UTF8_ENCODING);
    await expect(
      ensureCloudflared({
        configDir,
        platform: PLATFORM_LINUX,
        arch: ARCH_X64,
        env: { [ENV_VAR_CLOUDFLARED_PATH]: customBinaryPath },
        forceUpdate: true,
        fetchImpl: existingFetch,
      }),
    ).rejects.toThrow(ENV_VAR_CLOUDFLARED_PATH);
  });
});

describe("dirpeek perma live hotkeys", () => {
  it("supports c re-copy (masked), r reveal, and Ctrl+C clean unlatch with raw mode restored", async () => {
    const dir = await makeTempDir();
    const ws = await makeWorkspace();
    const configPath = path.join(dir, CONFIG_FILE_NAME);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: OLD_SECRET,
    });

    let stopCalls = ZERO;
    let clientStarted = false;
    const fakeFactory: RelayClientFactory = (options: RelayClientOptions) => ({
      wsUrl: buildRelayWebSocketUrl(options.relayUrl),
      getState: () => "connected",
      start: () => {
        clientStarted = true;
        options.onConnected?.(options.dispatcher.workspaceName);
      },
      stop: async () => {
        stopCalls += ONE;
      },
    });

    const copiedUrls: string[] = [];
    const captured = createCapturedIo(true);
    const runPromise = runCli([COMMAND_PERMA, ws.root], {
      io: captured.io,
      env: { [ENV_VAR_CONFIG]: configPath },
      createRelayClient: fakeFactory,
      copyToClipboard: async (text) => {
        copiedUrls.push(text);
        return { copied: true };
      },
      registerSignalHandlers: () => () => undefined,
    });

    await waitForCondition(() => clientStarted);
    expect(captured.getStdout()).toContain(
      "Controls:  [c] copy URL | [r] reveal URL | [Ctrl+C] stop sharing this folder",
    );
    expect(captured.rawModeHistory).toEqual([true]);

    captured.stdin.write(HOTKEY_COPY_LOWER);
    await waitForCondition(() => captured.getStdout().includes(STATUS_LABEL_COPY));
    expect(copiedUrls).toEqual([`${SAMPLE_RELAY_URL}/mcp/${OLD_SECRET}`]);
    expect(captured.getStdout()).not.toContain(OLD_SECRET);

    captured.stdin.write(HOTKEY_REVEAL_LOWER);
    await waitForCondition(() => captured.getStdout().includes(STATUS_LABEL_REVEAL));
    expect(captured.getStdout()).toContain(`${SAMPLE_RELAY_URL}/mcp/${OLD_SECRET}`);

    captured.stdin.write(HOTKEY_CTRL_C);
    const exitCode = await runPromise;
    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(stopCalls).toBe(ONE);
    expect(captured.rawModeHistory).toEqual([true, false]);
  });

  it("restores TTY raw mode on 4001 replaced, 401 auth failure, and 404 relay not found exits", async () => {
    const dir = await makeTempDir();
    const ws = await makeWorkspace();
    const configPath = path.join(dir, CONFIG_FILE_NAME);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: OLD_SECRET,
    });

    const exitTriggers: Array<{
      readonly expectedCode: number;
      readonly trigger: (options: RelayClientOptions) => void;
    }> = [
      {
        expectedCode: CLI_EXIT_OK,
        trigger: (options) =>
          options.onReplaced?.({
            code: WS_CLOSE_REPLACED_BY_NEW_SESSION,
            reason: WS_CLOSE_REASON_REPLACED,
          }),
      },
      {
        expectedCode: CLI_EXIT_ERROR,
        trigger: (options) =>
          options.onAuthFailed?.({
            statusCode: HTTP_STATUS_UNAUTHORIZED,
            message: "Unauthorized",
          }),
      },
      {
        expectedCode: CLI_EXIT_ERROR,
        trigger: (options) =>
          options.onRelayNotFound?.({
            statusCode: HTTP_STATUS_NOT_FOUND,
            message: "Relay not found",
          }),
      },
    ];

    for (const scenario of exitTriggers) {
      const captured = createCapturedIo(true);
      let capturedOptions: RelayClientOptions | undefined;
      const fakeFactory: RelayClientFactory = (options: RelayClientOptions) => {
        capturedOptions = options;
        return {
          wsUrl: buildRelayWebSocketUrl(options.relayUrl),
          getState: () => "connecting",
          start: () => {
            queueMicrotask(() => {
              if (capturedOptions !== undefined) {
                scenario.trigger(capturedOptions);
              }
            });
          },
          stop: async () => undefined,
        };
      };

      const exitCode = await runCli([COMMAND_PERMA, ws.root], {
        io: captured.io,
        env: { [ENV_VAR_CONFIG]: configPath },
        createRelayClient: fakeFactory,
        registerSignalHandlers: () => () => undefined,
      });

      expect(exitCode).toBe(scenario.expectedCode);
      expect(captured.rawModeHistory).toEqual([true, false]);
    }
  });

  it("resumes paused stdin so hotkeys fire immediately after first-run perma onboarding readline closes", async () => {
    const dir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const ws = await makeWorkspace();
    const configPath = path.join(dir, CONFIG_FILE_NAME);

    let stopCalls = ZERO;
    let clientStarted = false;
    const fakeFactory: RelayClientFactory = (options: RelayClientOptions) => ({
      wsUrl: buildRelayWebSocketUrl(options.relayUrl),
      getState: () => "connected",
      start: () => {
        clientStarted = true;
        options.onConnected?.(options.dispatcher.workspaceName);
      },
      stop: async () => {
        stopCalls += ONE;
      },
    });

    const copiedUrls: string[] = [];
    const captured = createCapturedIo(true);
    const runPromise = runCli([COMMAND_PERMA, ws.root], {
      io: captured.io,
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      runWrangler: async (options) => {
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
          return {
            exitCode: CLI_EXIT_OK,
            stdout: `│ Account │ ${SAMPLE_ACCOUNT_ID} │`,
            stderr: "",
          };
        }
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_DEPLOY) {
          return {
            exitCode: CLI_EXIT_OK,
            stdout: SAMPLE_RELAY_URL,
            stderr: "",
          };
        }
        return { exitCode: CLI_EXIT_OK, stdout: "ok", stderr: "" };
      },
      fetchImpl: createHealthyFetch(),
      sleep: async () => delay(ZERO_MS),
      generateSecret: () => OLD_SECRET,
      createRelayClient: fakeFactory,
      copyToClipboard: async (text) => {
        copiedUrls.push(text);
        return { copied: true };
      },
      registerSignalHandlers: () => () => undefined,
    });

    await waitForCondition(() => captured.getStdout().includes("Enter choice"));
    captured.stdin.write(`${PERMA_SETUP_CHOICE_CREATE}${NEWLINE_CHAR}`);

    await waitForCondition(() => clientStarted);
    expect(captured.stdin.isPaused()).toBe(false);

    captured.stdin.write(HOTKEY_REVEAL_LOWER);
    await waitForCondition(() =>
      captured.getStdout().includes(STATUS_LABEL_REVEAL),
    );
    expect(captured.getStdout()).toContain(`${SAMPLE_RELAY_URL}/mcp/${OLD_SECRET}`);

    captured.stdin.write(HOTKEY_CTRL_C);
    const exitCode = await runPromise;
    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(stopCalls).toBe(ONE);
    expect(copiedUrls.length).toBeGreaterThanOrEqual(ONE);
  });

  it("ignores pasted multi-char chunks, bracketed pastes, and fragmented ANSI sequences while keeping Ctrl+C responsive", () => {
    const stdin = new PassThrough();
    let copyCount = ZERO;
    let revealCount = ZERO;
    let interruptCount = ZERO;

    const detach = attachSessionHotkeys({
      stdin,
      onCopy: () => {
        copyCount += ONE;
      },
      onReveal: () => {
        revealCount += ONE;
      },
      onInterrupt: () => {
        interruptCount += ONE;
      },
    });

    stdin.write("dirpeek perma");
    stdin.write("copy command");
    stdin.write(`${BRACKETED_PASTE_START}crCR${BRACKETED_PASTE_END}`);
    stdin.write(BRACKETED_PASTE_START);
    stdin.write(HOTKEY_COPY_LOWER);
    stdin.write(HOTKEY_REVEAL_LOWER);
    stdin.write(BRACKETED_PASTE_END);
    stdin.write("\u001b[20");
    stdin.write("0~");
    stdin.write(HOTKEY_REVEAL_LOWER);
    stdin.write("\u001b[20");
    stdin.write("1~");
    stdin.write("\u001b[");
    stdin.write("C");
    stdin.write("\u001b");
    stdin.write("O");
    stdin.write("C");

    expect(copyCount).toBe(ZERO);
    expect(revealCount).toBe(ZERO);
    expect(interruptCount).toBe(ZERO);

    stdin.write(HOTKEY_COPY_LOWER);
    stdin.write(HOTKEY_REVEAL_LOWER);
    expect(copyCount).toBe(ONE);
    expect(revealCount).toBe(ONE);

    stdin.write(`${BRACKETED_PASTE_START}pasted${HOTKEY_CTRL_C}`);
    expect(interruptCount).toBe(ONE);

    detach();
  });
});
