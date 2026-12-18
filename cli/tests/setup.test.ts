import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  HTTP_STATUS_OK,
  HTTP_STATUS_SERVICE_UNAVAILABLE,
  RELAY_SECRET_ENV_VAR,
} from "@dirpeek/shared";
import { parseCliArgs } from "../src/cli/args.js";
import {
  copyTextToClipboard,
  getClipboardCandidates,
  type ClipboardCommandCandidate,
} from "../src/cli/clipboard.js";
import {
  runCloudflareSetup,
  type RunCloudflareSetupParams,
} from "../src/cli/cloudflareSetup.js";
import { loadStoredConfig, saveStoredConfig } from "../src/cli/config.js";
import {
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  COMMAND_SETUP,
  COMMAND_URL,
  CONFIG_FILE_NAME,
  ENV_VAR_CONFIG,
  ENV_VAR_RELAY_DIR,
  FLAG_COPY,
  FLAG_HELP_LONG,
  FLAG_HELP_SHORT,
  FLAG_REVEAL,
  MASKED_SECRET_DISPLAY,
  PLATFORM_DARWIN,
  PLATFORM_LINUX,
  PLATFORM_WIN32,
} from "../src/cli/constants.js";
import { CliConfigError, CliUsageError } from "../src/cli/errors.js";
import { verifyRelayHealth } from "../src/cli/healthCheck.js";
import { resolveRelayDirectory } from "../src/cli/relayLocator.js";
import { runCli } from "../src/cli/run.js";
import {
  CLIPBOARD_CMD_DARWIN,
  CLIPBOARD_CMD_WIN32,
  CLIPBOARD_CMD_WL_COPY,
  CLIPBOARD_CMD_XCLIP,
  CLIPBOARD_CMD_XSEL,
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
  WranglerRunOptions,
  WranglerRunner,
} from "../src/cli/types.js";
import {
  extractWorkersDevUrl,
  extractWranglerAccountIds,
  isWranglerAuthenticated,
  isWranglerWorkerNotFound,
} from "../src/cli/wranglerOutput.js";
import { resolveWranglerEntrypoint } from "../src/cli/wranglerRunner.js";
import { NEWLINE_CHAR, ONE, UTF8_ENCODING, ZERO } from "../src/constants.js";
import { buildRelayStickyMcpUrl } from "../src/relay/url.js";

const SAMPLE_RELAY_URL = "https://dirpeek-relay.alice-dev.workers.dev";
const SAMPLE_SECRET =
  "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
const SAMPLE_STICKY_URL = `${SAMPLE_RELAY_URL}/mcp/${SAMPLE_SECRET}`;
const SAMPLE_ACCOUNT_ID = "0123456789abcdef0123456789abcdef";
const OTHER_ACCOUNT_ID = "fedcba9876543210fedcba9876543210";
const TWO = 2;
const THREE = 3;
const FOUR = 4;
const ZERO_MS = 0;

interface CapturedIo {
  readonly io: CliIo;
  getStdout(): string;
  getStderr(): string;
}

const tempDirs: string[] = [];

function createCapturedIo(isInteractive: boolean = true): CapturedIo {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];

  stdout.on("data", (chunk: Buffer | string) => {
    stdoutChunks.push(chunk.toString());
  });
  stderr.on("data", (chunk: Buffer | string) => {
    stderrChunks.push(chunk.toString());
  });

  return {
    io: { stdin, stdout, stderr, isInteractive },
    getStdout(): string {
      return stdoutChunks.join("");
    },
    getStderr(): string {
      return stderrChunks.join("");
    },
  };
}

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dirpeek-setup-test-"));
  tempDirs.push(dir);
  return dir;
}

async function makeFakeRelayDir(): Promise<string> {
  const dir = await makeTempDir();
  await fs.writeFile(
    path.join(dir, WRANGLER_CONFIG_FILE_NAME),
    "name = \"dirpeek-relay\"\n",
    UTF8_ENCODING,
  );
  return dir;
}

function createJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const instantSleep = async (): Promise<void> => undefined;

async function invokeCloudflareSetup(
  params: Omit<RunCloudflareSetupParams, "platform" | "homeDir">,
): Promise<number> {
  try {
    return await runCloudflareSetup({
      ...params,
      platform: process.platform,
      homeDir: os.homedir(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    params.io.stderr.write(`Error: ${message}${NEWLINE_CHAR}`);
    return CLI_EXIT_ERROR;
  }
}

afterEach(async () => {
  while (tempDirs.length > ZERO) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("setup and url argument parsing", () => {
  it("parses setup, url, and help flags cleanly", () => {
    expect(parseCliArgs([COMMAND_SETUP])).toEqual({ kind: "setup", update: false });
    expect(parseCliArgs([COMMAND_SETUP, FLAG_HELP_LONG])).toEqual({
      kind: "setup_help",
    });
    expect(parseCliArgs([COMMAND_SETUP, FLAG_HELP_SHORT])).toEqual({
      kind: "setup_help",
    });
    expect(parseCliArgs([COMMAND_URL])).toEqual({
      kind: "url",
      mode: "masked",
    });
    expect(parseCliArgs([COMMAND_URL, FLAG_COPY])).toEqual({
      kind: "url",
      mode: "copy",
    });
    expect(parseCliArgs([COMMAND_URL, FLAG_REVEAL])).toEqual({
      kind: "url",
      mode: "reveal",
    });
    expect(parseCliArgs([COMMAND_URL, FLAG_HELP_LONG])).toEqual({
      kind: "url_help",
    });
    expect(parseCliArgs([COMMAND_URL, FLAG_HELP_SHORT])).toEqual({
      kind: "url_help",
    });
  });

  it("rejects conflicting and unknown flags for setup and url", () => {
    expect(() => parseCliArgs([COMMAND_SETUP, "--unknown"])).toThrow(
      CliUsageError,
    );
    expect(() => parseCliArgs([COMMAND_SETUP, "extra"])).toThrow(
      CliUsageError,
    );
    expect(() => parseCliArgs([COMMAND_URL, FLAG_COPY, FLAG_REVEAL])).toThrow(
      CliUsageError,
    );
    expect(() => parseCliArgs([COMMAND_URL, "--bad"])).toThrow(CliUsageError);
    expect(() => parseCliArgs([COMMAND_URL, "extra"])).toThrow(CliUsageError);
  });

  it("renders help for top-level, setup, and url commands", async () => {
    const mainIo = createCapturedIo(false);
    expect(await runCli([FLAG_HELP_LONG], { io: mainIo.io })).toBe(CLI_EXIT_OK);
    expect(mainIo.getStdout()).toContain("dirpeek setup");
    expect(mainIo.getStdout()).toContain("dirpeek url");

    const setupIo = createCapturedIo(false);
    expect(
      await runCli([COMMAND_SETUP, FLAG_HELP_LONG], { io: setupIo.io }),
    ).toBe(CLI_EXIT_OK);
    expect(setupIo.getStdout()).toContain("dirpeek setup [--update | --help | -h]");

    const urlIo = createCapturedIo(false);
    expect(await runCli([COMMAND_URL, FLAG_HELP_LONG], { io: urlIo.io })).toBe(
      CLI_EXIT_OK,
    );
    expect(urlIo.getStdout()).toContain("--copy");
    expect(urlIo.getStdout()).toContain("--reveal");
  });
});

describe("Wrangler output parsing", () => {
  it("extracts workers.dev URLs across ANSI codes and multi-line output", () => {
    const realisticOutput = [
      "wrangler 4.76.0",
      "Dashboard: https://dash.cloudflare.com/account/workers",
      "Uploaded dirpeek-relay (1.42 sec)",
      "Deployed dirpeek-relay triggers (0.38 sec)",
      `  \u001b[36m\u001b]8;;${SAMPLE_RELAY_URL}\u0007${SAMPLE_RELAY_URL}/\u001b]8;;\u0007\u001b[0m`,
      "Current Version ID: 11111111-2222-3333-4444-555555555555",
    ].join(NEWLINE_CHAR);

    expect(extractWorkersDevUrl(realisticOutput)).toBe(SAMPLE_RELAY_URL);
  });

  it("handles trailing punctuation and rejects missing or malformed URLs", () => {
    expect(
      extractWorkersDevUrl(`Deployed at ${SAMPLE_RELAY_URL}.`),
    ).toBe(SAMPLE_RELAY_URL);
    expect(extractWorkersDevUrl("No deployed url here")).toBeNull();
    expect(extractWorkersDevUrl("Visit https://workers.dev for info")).toBeNull();
    expect(
      extractWorkersDevUrl("https://dirpeek-relay.alice.workers.dev?token=bad"),
    ).toBeNull();
  });

  it("detects Wrangler authentication status from exit code and output", () => {
    expect(
      isWranglerAuthenticated({
        exitCode: CLI_EXIT_OK,
        stdout: "You are logged in with an OAuth Token",
        stderr: "",
      }),
    ).toBe(true);
    expect(
      isWranglerAuthenticated({
        exitCode: CLI_EXIT_ERROR,
        stdout: "",
        stderr: "Not logged in",
      }),
    ).toBe(false);
    expect(
      isWranglerAuthenticated({
        exitCode: CLI_EXIT_OK,
        stdout: "\u001b[33mYou are not authenticated. Please run `wrangler login`.\u001b[0m",
        stderr: "",
      }),
    ).toBe(false);
  });

  it("extracts Cloudflare account IDs from wrangler whoami output and enforces strict Worker-not-found matching", () => {
    const tableOutput = [
      "│ Account Name  │ Account ID                       │",
      `│ Alice Account │ ${SAMPLE_ACCOUNT_ID} │`,
      `│ Team Account  │ ${OTHER_ACCOUNT_ID.toUpperCase()} │`,
    ].join(NEWLINE_CHAR);
    expect(
      extractWranglerAccountIds({
        exitCode: CLI_EXIT_OK,
        stdout: tableOutput,
        stderr: "",
      }),
    ).toEqual([SAMPLE_ACCOUNT_ID, OTHER_ACCOUNT_ID]);

    expect(
      extractWranglerAccountIds({
        exitCode: CLI_EXIT_OK,
        stdout: `Account ID: ${SAMPLE_ACCOUNT_ID}`,
        stderr: "",
      }),
    ).toEqual([SAMPLE_ACCOUNT_ID]);

    expect(
      isWranglerWorkerNotFound({
        exitCode: CLI_EXIT_ERROR,
        stdout: "",
        stderr: "workers.api.error.script_not_found [code: 10007]",
      }),
    ).toBe(true);
    expect(
      isWranglerWorkerNotFound({
        exitCode: CLI_EXIT_ERROR,
        stdout: "",
        stderr: 'Worker "dirpeek-relay" does not exist',
      }),
    ).toBe(true);
    expect(
      isWranglerWorkerNotFound({
        exitCode: CLI_EXIT_ERROR,
        stdout: "",
        stderr: "Account not found",
      }),
    ).toBe(false);
    expect(
      isWranglerWorkerNotFound({
        exitCode: CLI_EXIT_ERROR,
        stdout: "",
        stderr: "Config file not found",
      }),
    ).toBe(false);
    expect(
      isWranglerWorkerNotFound({
        exitCode: CLI_EXIT_ERROR,
        stdout: "",
        stderr: "Could not find wrangler.toml",
      }),
    ).toBe(false);
  });
});

describe("package-relative relay locator and Wrangler entrypoint", () => {
  it("locates relay/ relative to package path even when process.cwd() is an unrelated temp folder", async () => {
    const unrelatedDir = await makeTempDir();
    const originalCwd = process.cwd();
    try {
      process.chdir(unrelatedDir);
      const resolved = await resolveRelayDirectory({ env: {} });
      const stat = await fs.stat(path.join(resolved, WRANGLER_CONFIG_FILE_NAME));
      expect(stat.isFile()).toBe(true);
      expect(path.resolve(resolved)).not.toBe(path.resolve(unrelatedDir));
    } finally {
      process.chdir(originalCwd);
    }
  });

  it("supports DIRPEEK_RELAY_DIR override and rejects invalid relay paths", async () => {
    const fakeRelayDir = await makeFakeRelayDir();
    const resolved = await resolveRelayDirectory({
      env: { [ENV_VAR_RELAY_DIR]: fakeRelayDir },
    });
    expect(resolved).toBe(path.resolve(fakeRelayDir));

    const emptyDir = await makeTempDir();
    await expect(
      resolveRelayDirectory({
        env: { [ENV_VAR_RELAY_DIR]: emptyDir },
      }),
    ).rejects.toBeInstanceOf(CliConfigError);

    const fakeModuleUrl = pathToFileURL(
      path.join(emptyDir, "pkg", "dist", "cli", "relayLocator.js"),
    ).toString();
    await expect(
      resolveRelayDirectory({
        env: {},
        moduleUrl: fakeModuleUrl,
      }),
    ).rejects.toBeInstanceOf(CliConfigError);
  });

  it("resolves installed wrangler JS entrypoint and fails cleanly when unavailable", async () => {
    const relayDir = await resolveRelayDirectory({ env: {} });
    const entrypoint = resolveWranglerEntrypoint(relayDir);
    expect(entrypoint.endsWith(".js")).toBe(true);
    const stat = await fs.stat(entrypoint);
    expect(stat.isFile()).toBe(true);

    const isolatedDir = await makeTempDir();
    const isolatedModuleUrl = pathToFileURL(
      path.join(isolatedDir, "isolated.js"),
    ).toString();
    expect(() =>
      resolveWranglerEntrypoint(isolatedDir, isolatedModuleUrl),
    ).toThrow(CliConfigError);
  });
});

describe("cross-platform clipboard helper", () => {
  it("selects platform-specific clipboard binaries and falls back cleanly", async () => {
    expect(
      getClipboardCandidates(PLATFORM_WIN32).map((item) => item.command),
    ).toEqual([CLIPBOARD_CMD_WIN32]);
    expect(
      getClipboardCandidates(PLATFORM_DARWIN).map((item) => item.command),
    ).toEqual([CLIPBOARD_CMD_DARWIN]);
    expect(
      getClipboardCandidates(PLATFORM_LINUX).map((item) => item.command),
    ).toEqual([
      CLIPBOARD_CMD_WL_COPY,
      CLIPBOARD_CMD_XCLIP,
      CLIPBOARD_CMD_XSEL,
    ]);

    const attempted: string[] = [];
    const fallbackResult = await copyTextToClipboard(
      SAMPLE_STICKY_URL,
      { platform: PLATFORM_LINUX, env: {} },
      async (candidate: ClipboardCommandCandidate, text: string) => {
        attempted.push(candidate.command);
        expect(text).toBe(SAMPLE_STICKY_URL);
        return candidate.command === CLIPBOARD_CMD_XCLIP;
      },
    );
    expect(fallbackResult).toEqual({ copied: true });
    expect(attempted).toEqual([CLIPBOARD_CMD_WL_COPY, CLIPBOARD_CMD_XCLIP]);

    const unavailableResult = await copyTextToClipboard(
      SAMPLE_STICKY_URL,
      { platform: PLATFORM_LINUX, env: {} },
      async () => false,
    );
    expect(unavailableResult).toEqual({ copied: false });
  });
});

describe("preserved Cloudflare Wrangler setup module", () => {
  it("completes Cloudflare relay setup when already logged in without leaking the secret", async () => {
    const tempDir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const configPath = path.join(tempDir, CONFIG_FILE_NAME);
    const calls: WranglerRunOptions[] = [];
    const copiedTexts: string[] = [];
    const healthUrls: string[] = [];

    const runWrangler: WranglerRunner = async (options) => {
      calls.push(options);
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
        return { exitCode: CLI_EXIT_OK, stdout: "Logged in as alice@example.com", stderr: "" };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_DEPLOY) {
        return {
          exitCode: CLI_EXIT_OK,
          stdout: `Deployed dirpeek-relay triggers\n  ${SAMPLE_RELAY_URL}\n`,
          stderr: "",
        };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_SECRET) {
        return { exitCode: CLI_EXIT_OK, stdout: "Success! Uploaded secret", stderr: "" };
      }
      return { exitCode: CLI_EXIT_ERROR, stdout: "", stderr: "Unexpected call" };
    };

    const fetchImpl: FetchFunction = async (input) => {
      healthUrls.push(String(input));
      return createJsonResponse(HTTP_STATUS_OK, { ok: true });
    };

    const captured = createCapturedIo(true);
    const exitCode = await invokeCloudflareSetup({
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      io: captured.io,
      runWrangler,
      fetchImpl,
      copyToClipboard: async (text) => {
        copiedTexts.push(text);
        return { copied: true };
      },
      generateSecret: () => SAMPLE_SECRET,
      sleep: instantSleep,
    });

    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(calls.length).toBe(THREE);
    expect(calls[ZERO]?.args).toEqual([WRANGLER_SUBCOMMAND_WHOAMI]);
    expect(calls[ONE]?.args).toEqual([WRANGLER_SUBCOMMAND_DEPLOY]);
    expect(calls[ONE]?.cwd).toBe(path.resolve(relayDir));
    expect(calls[TWO]?.args).toEqual([
      WRANGLER_SUBCOMMAND_SECRET,
      WRANGLER_SUBCOMMAND_PUT,
      RELAY_SECRET_ENV_VAR,
    ]);
    expect(calls[TWO]?.args.join(" ")).not.toContain(SAMPLE_SECRET);
    expect(calls[TWO]?.stdinInput).toBe(`${SAMPLE_SECRET}${NEWLINE_CHAR}`);
    expect(healthUrls).toEqual([`${SAMPLE_RELAY_URL}/health`]);
    expect(copiedTexts).toEqual([SAMPLE_STICKY_URL]);

    const saved = await loadStoredConfig(configPath);
    expect(saved).toEqual({
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
      workerName: RELAY_WORKER_NAME,
    });

    const withAccountConfigPath = path.join(tempDir, "with-account-config.json");
    const withAccountIo = createCapturedIo(true);
    const withAccountExit = await invokeCloudflareSetup({
      env: {
        [ENV_VAR_CONFIG]: withAccountConfigPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      io: withAccountIo.io,
      runWrangler: async (options) => {
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
          return {
            exitCode: CLI_EXIT_OK,
            stdout: `│ Alice │ ${SAMPLE_ACCOUNT_ID} │`,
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
      fetchImpl,
      copyToClipboard: async () => ({ copied: true }),
      generateSecret: () => SAMPLE_SECRET,
      sleep: instantSleep,
    });
    expect(withAccountExit).toBe(CLI_EXIT_OK);
    expect(await loadStoredConfig(withAccountConfigPath)).toEqual({
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
      workerName: RELAY_WORKER_NAME,
      accountId: SAMPLE_ACCOUNT_ID,
    });

    const stdout = captured.getStdout();
    const stderr = captured.getStderr();
    expect(stdout).toContain(`${SAMPLE_RELAY_URL}/mcp/<${RELAY_SECRET_ENV_VAR}>`);
    expect(stdout).toContain("dirpeek url --copy");
    expect(stdout).toContain("dirpeek url --reveal");
    expect(stdout).not.toContain(SAMPLE_SECRET);
    expect(stderr).not.toContain(SAMPLE_SECRET);
  });

  it("triggers interactive login when unauthenticated and retries /health briefly", async () => {
    const tempDir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const configPath = path.join(tempDir, CONFIG_FILE_NAME);
    const invokedSubcommands: string[] = [];
    let healthAttempt = ZERO;

    const runWrangler: WranglerRunner = async (options) => {
      invokedSubcommands.push(options.args[ZERO] ?? "");
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
        return {
          exitCode: CLI_EXIT_ERROR,
          stdout: "",
          stderr: "You are not authenticated",
        };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_LOGIN) {
        expect(options.mode).toBe("interactive");
        return { exitCode: CLI_EXIT_OK, stdout: "Successfully logged in", stderr: "" };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_DEPLOY) {
        expect(options.mode).toBe("stream_capture");
        return {
          exitCode: CLI_EXIT_OK,
          stdout: `\u001b[32m${SAMPLE_RELAY_URL}\u001b[0m`,
          stderr: "",
        };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_SECRET) {
        return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
      }
      return { exitCode: CLI_EXIT_ERROR, stdout: "", stderr: "" };
    };

    const fetchImpl: FetchFunction = async () => {
      healthAttempt += ONE;
      if (healthAttempt === ONE) {
        return createJsonResponse(HTTP_STATUS_SERVICE_UNAVAILABLE, { ok: false });
      }
      return createJsonResponse(HTTP_STATUS_OK, { ok: true });
    };

    const captured = createCapturedIo(true);
    const exitCode = await invokeCloudflareSetup({
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      io: captured.io,
      runWrangler,
      fetchImpl,
      copyToClipboard: async () => ({ copied: false }),
      generateSecret: () => SAMPLE_SECRET,
      sleep: instantSleep,
    });

    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(invokedSubcommands).toEqual([
      WRANGLER_SUBCOMMAND_WHOAMI,
      WRANGLER_SUBCOMMAND_LOGIN,
      WRANGLER_SUBCOMMAND_DEPLOY,
      WRANGLER_SUBCOMMAND_SECRET,
    ]);
    expect(healthAttempt).toBe(TWO);
    expect(captured.getStdout()).toContain("browser window");
    expect(captured.getStdout()).toContain("Automatic copy unavailable");
    expect(captured.getStdout()).not.toContain(SAMPLE_SECRET);
  });

  it("fails fast in non-interactive mode without invoking Wrangler", async () => {
    const tempDir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    let wranglerCalled = false;

    const captured = createCapturedIo(false);
    const exitCode = await invokeCloudflareSetup({
      env: {
        [ENV_VAR_CONFIG]: path.join(tempDir, CONFIG_FILE_NAME),
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      io: captured.io,
      runWrangler: async () => {
        wranglerCalled = true;
        return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
      },
    });

    expect(exitCode).toBe(CLI_EXIT_ERROR);
    expect(wranglerCalled).toBe(false);
    expect(captured.getStderr()).toContain("dirpeek init --relay-url");
  });

  it("handles login, deploy, missing-URL, secret-upload (with redaction), and health failures cleanly", async () => {
    const tempDir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const configPath = path.join(tempDir, CONFIG_FILE_NAME);
    const baseEnv = {
      [ENV_VAR_CONFIG]: configPath,
      [ENV_VAR_RELAY_DIR]: relayDir,
    };

    const loginFailIo = createCapturedIo(true);
    const loginFailCode = await invokeCloudflareSetup({
      env: baseEnv,
      io: loginFailIo.io,
      runWrangler: async (options) => {
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
          return { exitCode: CLI_EXIT_ERROR, stdout: "", stderr: "Not authenticated" };
        }
        return { exitCode: CLI_EXIT_ERROR, stdout: "", stderr: "Cancelled" };
      },
      sleep: instantSleep,
    });
    expect(loginFailCode).toBe(CLI_EXIT_ERROR);
    expect(loginFailIo.getStderr()).toContain("login failed");

    const deployFailIo = createCapturedIo(true);
    const deployFailCode = await invokeCloudflareSetup({
      env: baseEnv,
      io: deployFailIo.io,
      runWrangler: async (options) => {
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
          return { exitCode: CLI_EXIT_OK, stdout: "ok", stderr: "" };
        }
        return { exitCode: CLI_EXIT_ERROR, stdout: "", stderr: "Deploy error" };
      },
      sleep: instantSleep,
    });
    expect(deployFailCode).toBe(CLI_EXIT_ERROR);
    expect(deployFailIo.getStderr()).toContain("Failed to deploy");

    const noUrlIo = createCapturedIo(true);
    const noUrlCode = await invokeCloudflareSetup({
      env: baseEnv,
      io: noUrlIo.io,
      runWrangler: async (options) => {
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
          return { exitCode: CLI_EXIT_OK, stdout: "ok", stderr: "" };
        }
        return { exitCode: CLI_EXIT_OK, stdout: "Deployed without url", stderr: "" };
      },
      sleep: instantSleep,
    });
    expect(noUrlCode).toBe(CLI_EXIT_ERROR);
    expect(noUrlIo.getStderr()).toContain("workers.dev");

    const secretFailIo = createCapturedIo(true);
    const secretFailCode = await invokeCloudflareSetup({
      env: baseEnv,
      io: secretFailIo.io,
      runWrangler: async (options) => {
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
          return { exitCode: CLI_EXIT_OK, stdout: "ok", stderr: "" };
        }
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_DEPLOY) {
          return { exitCode: CLI_EXIT_OK, stdout: SAMPLE_RELAY_URL, stderr: "" };
        }
        return {
          exitCode: CLI_EXIT_ERROR,
          stdout: "",
          stderr: `Failed to store secret value ${SAMPLE_SECRET}`,
        };
      },
      generateSecret: () => SAMPLE_SECRET,
      sleep: instantSleep,
    });
    expect(secretFailCode).toBe(CLI_EXIT_ERROR);
    expect(secretFailIo.getStderr()).toContain(MASKED_SECRET_DISPLAY);
    expect(secretFailIo.getStderr()).not.toContain(SAMPLE_SECRET);

    const secretThrowIo = createCapturedIo(true);
    const secretThrowCode = await invokeCloudflareSetup({
      env: baseEnv,
      io: secretThrowIo.io,
      runWrangler: async (options) => {
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
          return { exitCode: CLI_EXIT_OK, stdout: "ok", stderr: "" };
        }
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_DEPLOY) {
          return { exitCode: CLI_EXIT_OK, stdout: SAMPLE_RELAY_URL, stderr: "" };
        }
        throw new Error(`Unexpected crash leaking ${SAMPLE_SECRET}`);
      },
      generateSecret: () => SAMPLE_SECRET,
      sleep: instantSleep,
    });
    expect(secretThrowCode).toBe(CLI_EXIT_ERROR);
    expect(secretThrowIo.getStderr()).toContain(MASKED_SECRET_DISPLAY);
    expect(secretThrowIo.getStderr()).not.toContain(SAMPLE_SECRET);

    const healthFailIo = createCapturedIo(true);
    const healthFailCode = await invokeCloudflareSetup({
      env: baseEnv,
      io: healthFailIo.io,
      runWrangler: async (options) => {
        if (options.args[ZERO] === WRANGLER_SUBCOMMAND_DEPLOY) {
          return { exitCode: CLI_EXIT_OK, stdout: SAMPLE_RELAY_URL, stderr: "" };
        }
        return { exitCode: CLI_EXIT_OK, stdout: "ok", stderr: "" };
      },
      fetchImpl: async () =>
        createJsonResponse(HTTP_STATUS_SERVICE_UNAVAILABLE, { ok: false }),
      generateSecret: () => SAMPLE_SECRET,
      sleep: instantSleep,
    });
    expect(healthFailCode).toBe(CLI_EXIT_ERROR);
    expect(healthFailIo.getStderr()).toContain("health check failed");
    expect(healthFailIo.getStderr()).not.toContain(SAMPLE_SECRET);
    expect(await loadStoredConfig(configPath)).toBeNull();
  });

  it("verifies relay health retries and rejects non-ok bodies", async () => {
    let calls = ZERO;
    await expect(
      verifyRelayHealth({
        relayUrl: SAMPLE_RELAY_URL,
        fetchImpl: async () => {
          calls += ONE;
          return createJsonResponse(HTTP_STATUS_OK, { ok: false });
        },
        sleep: instantSleep,
        maxAttempts: FOUR,
        retryDelayMs: ZERO_MS,
      }),
    ).rejects.toBeInstanceOf(CliConfigError);
    expect(calls).toBe(FOUR);
  });
});

describe("lightweight zero-account dirpeek setup command", () => {
  it("prepares config dir, reuses existing cloudflared without touching Wrangler, and prints quickstart", async () => {
    const tempDir = await makeTempDir();
    const configDir = path.join(tempDir, "nested-config");
    const configPath = path.join(configDir, CONFIG_FILE_NAME);
    const fakeBinary = path.join(configDir, "bin", "cloudflared");
    let wranglerCalled = false;

    const captured = createCapturedIo(false);
    const exitCode = await runCli([COMMAND_SETUP], {
      cwd: tempDir,
      env: { [ENV_VAR_CONFIG]: configPath },
      io: captured.io,
      runWrangler: async () => {
        wranglerCalled = true;
        return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
      },
      ensureCloudflared: async () => ({
        binaryPath: fakeBinary,
        source: "managed",
      }),
    });

    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(wranglerCalled).toBe(false);
    const dirStat = await fs.stat(configDir);
    expect(dirStat.isDirectory()).toBe(true);

    const stdout = captured.getStdout();
    expect(stdout).toContain("no cloud account needed");
    expect(stdout).toContain("dirpeek temp");
    expect(stdout).toContain("dirpeek perma");
    expect(stdout).toContain("Ctrl+C");
    expect(stdout).toContain("stop sharing this folder. Other permanent sessions stay active.");
    expect(stdout).toContain(fakeBinary);
  });

  it("reports auto-download progress and handles cloudflared installation errors cleanly", async () => {
    const tempDir = await makeTempDir();
    const configDir = path.join(tempDir, "download-config");
    const configPath = path.join(configDir, CONFIG_FILE_NAME);
    const downloadedPath = path.join(configDir, "bin", "cloudflared");
    let wranglerCalled = false;

    const downloadIo = createCapturedIo(false);
    const downloadCode = await runCli([COMMAND_SETUP], {
      env: { [ENV_VAR_CONFIG]: configPath },
      io: downloadIo.io,
      runWrangler: async () => {
        wranglerCalled = true;
        return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
      },
      ensureCloudflared: async (options) => {
        options?.onStatus?.(`Downloading cloudflared into ${downloadedPath}...`);
        return {
          binaryPath: downloadedPath,
          source: "downloaded",
        };
      },
    });

    expect(downloadCode).toBe(CLI_EXIT_OK);
    expect(wranglerCalled).toBe(false);
    expect(downloadIo.getStdout()).toContain("Downloading cloudflared");
    expect(downloadIo.getStdout()).toContain(`Installed into ${downloadedPath}`);

    const failIo = createCapturedIo(false);
    const failCode = await runCli([COMMAND_SETUP], {
      env: { [ENV_VAR_CONFIG]: configPath },
      io: failIo.io,
      ensureCloudflared: async () => {
        throw new CliConfigError("Download failed offline");
      },
    });
    expect(failCode).toBe(CLI_EXIT_ERROR);
    expect(failIo.getStderr()).toContain("Download failed offline");
  });
});

describe("dirpeek url command", () => {
  it("prints masked URL by default, copies secret with --copy, and reveals exact URL with --reveal", async () => {
    const tempDir = await makeTempDir();
    const configPath = path.join(tempDir, CONFIG_FILE_NAME);
    const env = { [ENV_VAR_CONFIG]: configPath };

    const missingIo = createCapturedIo(false);
    const missingCode = await runCli([COMMAND_URL], { env, io: missingIo.io });
    expect(missingCode).toBe(CLI_EXIT_ERROR);
    expect(missingIo.getStderr()).toContain("No dirpeek configuration found");

    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
    });

    const maskedIo = createCapturedIo(false);
    const maskedCode = await runCli([COMMAND_URL], { env, io: maskedIo.io });
    expect(maskedCode).toBe(CLI_EXIT_OK);
    expect(maskedIo.getStdout()).toContain(
      `${SAMPLE_RELAY_URL}/mcp/<${RELAY_SECRET_ENV_VAR}>`,
    );
    expect(maskedIo.getStdout()).toContain("--copy");
    expect(maskedIo.getStdout()).toContain("--reveal");
    expect(maskedIo.getStdout()).not.toContain(SAMPLE_SECRET);

    const copiedValues: string[] = [];
    const copyIo = createCapturedIo(false);
    const copyCode = await runCli([COMMAND_URL, FLAG_COPY], {
      env,
      io: copyIo.io,
      copyToClipboard: async (text) => {
        copiedValues.push(text);
        return { copied: true };
      },
    });
    expect(copyCode).toBe(CLI_EXIT_OK);
    expect(copiedValues).toEqual([
      buildRelayStickyMcpUrl(SAMPLE_RELAY_URL, SAMPLE_SECRET),
    ]);
    expect(copyIo.getStdout()).toContain("Copied sticky MCP URL");
    expect(copyIo.getStdout()).not.toContain(SAMPLE_SECRET);

    const copyFailIo = createCapturedIo(false);
    const copyFailCode = await runCli([COMMAND_URL, FLAG_COPY], {
      env,
      io: copyFailIo.io,
      copyToClipboard: async () => ({ copied: false }),
    });
    expect(copyFailCode).toBe(CLI_EXIT_ERROR);
    expect(copyFailIo.getStderr()).toContain("dirpeek url --reveal");
    expect(copyFailIo.getStderr()).not.toContain(SAMPLE_SECRET);

    const revealIo = createCapturedIo(false);
    const revealCode = await runCli([COMMAND_URL, FLAG_REVEAL], {
      env,
      io: revealIo.io,
    });
    expect(revealCode).toBe(CLI_EXIT_OK);
    expect(revealIo.getStdout().trim()).toBe(SAMPLE_STICKY_URL);
  });
});
