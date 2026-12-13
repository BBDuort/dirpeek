import fs from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import {
  HTTP_STATUS_OK,
  RELAY_SECRET_ENV_VAR,
} from "@dirpeek/shared";
import { parseCliArgs } from "../src/cli/args.js";
import { loadStoredConfig, saveStoredConfig } from "../src/cli/config.js";
import {
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  COMMAND_PERMA,
  CONFIG_FILE_NAME,
  ENV_VAR_CONFIG,
  ENV_VAR_RELAY_DIR,
  FLAG_HELP_LONG,
  FLAG_HELP_SHORT,
  FLAG_YES_LONG,
  FLAG_YES_SHORT,
  PERMA_SETUP_CHOICE_CREATE,
  PERMA_SETUP_CHOICE_EXISTING,
  SIGNAL_SIGINT,
  SUBCOMMAND_RESET,
} from "../src/cli/constants.js";
import { CliUsageError } from "../src/cli/errors.js";
import { runCli } from "../src/cli/run.js";
import {
  RELAY_WORKER_NAME,
  WRANGLER_CONFIG_FILE_NAME,
  WRANGLER_FLAG_FORCE,
  WRANGLER_FLAG_NAME,
  WRANGLER_SUBCOMMAND_DELETE,
  WRANGLER_SUBCOMMAND_DEPLOY,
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
  CLOUDFLARED_BIN_DIR_NAME,
  CLOUDFLARED_BINARY_NAME_POSIX,
} from "../src/temp/cloudflaredConstants.js";
import { createTempWorkspace, type TempWorkspace } from "./helpers.js";

const LOCALHOST_HOST = "127.0.0.1";
const EPHEMERAL_PORT = 0;
const SAMPLE_RELAY_URL = "https://dirpeek-relay.consumer-dev.workers.dev";
const SAMPLE_SECRET =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const SAMPLE_EXISTING_SECRET = "existing-relay-secret-value-424242";
const WAIT_TIMEOUT_MS = 3000;
const POLL_INTERVAL_MS = 10;

interface CapturedIo {
  readonly io: CliIo;
  readonly stdin: PassThrough;
  getStdout(): string;
  getStderr(): string;
}

const tempDirs: string[] = [];
const tempWorkspaces: TempWorkspace[] = [];
const activeWsServers: WebSocketServer[] = [];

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
    stdin,
    getStdout(): string {
      return stdoutChunks.join("");
    },
    getStderr(): string {
      return stderrChunks.join("");
    },
  };
}

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dirpeek-perma-test-"));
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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitForCondition(
  condition: () => boolean,
  timeoutMs: number = WAIT_TIMEOUT_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error("Timed out waiting for condition");
    }
    await delay(POLL_INTERVAL_MS);
  }
}

async function startLocalWsServer(): Promise<{
  readonly baseUrl: string;
  readonly hasConnection: () => boolean;
}> {
  const wss = new WebSocketServer({
    host: LOCALHOST_HOST,
    port: EPHEMERAL_PORT,
  });
  activeWsServers.push(wss);
  await new Promise<void>((resolve, reject) => {
    wss.once("listening", () => resolve());
    wss.once("error", reject);
  });
  let connected = false;
  wss.on("connection", () => {
    connected = true;
  });
  const address = wss.address() as AddressInfo;
  return {
    baseUrl: `http://${LOCALHOST_HOST}:${address.port}`,
    hasConnection: () => connected,
  };
}

const instantSleep = async (): Promise<void> => undefined;

afterEach(async () => {
  while (activeWsServers.length > ZERO) {
    const wss = activeWsServers.pop();
    if (wss !== undefined) {
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    }
  }
  while (tempWorkspaces.length > ZERO) {
    const ws = tempWorkspaces.pop();
    if (ws !== undefined) {
      await ws.cleanup();
    }
  }
  while (tempDirs.length > ZERO) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("dirpeek perma and perma reset argument parsing and help", () => {
  it("parses perma, directory, reset, --yes, and help flags cleanly", () => {
    expect(parseCliArgs([COMMAND_PERMA])).toEqual({ kind: "perma" });
    expect(parseCliArgs([COMMAND_PERMA, "./project"])).toEqual({
      kind: "perma",
      directory: "./project",
    });
    expect(parseCliArgs([COMMAND_PERMA, FLAG_HELP_LONG])).toEqual({
      kind: "perma_help",
    });
    expect(parseCliArgs([COMMAND_PERMA, FLAG_HELP_SHORT])).toEqual({
      kind: "perma_help",
    });
    expect(parseCliArgs([COMMAND_PERMA, SUBCOMMAND_RESET])).toEqual({
      kind: "perma_reset",
      yes: false,
    });
    expect(
      parseCliArgs([COMMAND_PERMA, SUBCOMMAND_RESET, FLAG_YES_LONG]),
    ).toEqual({
      kind: "perma_reset",
      yes: true,
    });
    expect(
      parseCliArgs([COMMAND_PERMA, SUBCOMMAND_RESET, FLAG_YES_SHORT]),
    ).toEqual({
      kind: "perma_reset",
      yes: true,
    });
    expect(
      parseCliArgs([COMMAND_PERMA, SUBCOMMAND_RESET, FLAG_HELP_LONG]),
    ).toEqual({
      kind: "perma_reset_help",
    });
    expect(
      parseCliArgs([COMMAND_PERMA, SUBCOMMAND_RESET, FLAG_HELP_SHORT]),
    ).toEqual({
      kind: "perma_reset_help",
    });
  });

  it("rejects unknown options and extra arguments for perma and perma reset", () => {
    expect(() => parseCliArgs([COMMAND_PERMA, "--bad"])).toThrow(CliUsageError);
    expect(() => parseCliArgs([COMMAND_PERMA, "dir-a", "dir-b"])).toThrow(
      CliUsageError,
    );
    expect(() =>
      parseCliArgs([COMMAND_PERMA, SUBCOMMAND_RESET, "--bad"]),
    ).toThrow(CliUsageError);
    expect(() =>
      parseCliArgs([COMMAND_PERMA, SUBCOMMAND_RESET, "extra"]),
    ).toThrow(CliUsageError);
  });

  it("renders help for perma and perma reset", async () => {
    const permaHelpIo = createCapturedIo(false);
    expect(
      await runCli([COMMAND_PERMA, FLAG_HELP_LONG], { io: permaHelpIo.io }),
    ).toBe(CLI_EXIT_OK);
    expect(permaHelpIo.getStdout()).toContain("dirpeek perma [directory]");
    expect(permaHelpIo.getStdout()).toContain("dirpeek perma reset");

    const resetHelpIo = createCapturedIo(false);
    expect(
      await runCli([COMMAND_PERMA, SUBCOMMAND_RESET, FLAG_HELP_LONG], {
        io: resetHelpIo.io,
      }),
    ).toBe(CLI_EXIT_OK);
    expect(resetHelpIo.getStdout()).toContain(FLAG_YES_LONG);
    expect(resetHelpIo.getStdout()).toContain(RELAY_WORKER_NAME);
  });
});

describe("dirpeek perma unified workflow", () => {
  it("latches immediately when config.json is already configured", async () => {
    const ws = await createTempWorkspace("dirpeek-perma-configured-");
    tempWorkspaces.push(ws);
    const configDir = await makeTempDir();
    const configPath = path.join(configDir, CONFIG_FILE_NAME);
    const server = await startLocalWsServer();

    await saveStoredConfig(configPath, {
      relayUrl: server.baseUrl,
      secret: SAMPLE_EXISTING_SECRET,
    });

    const signalHolder: { trigger?: (signal: NodeJS.Signals) => void } = {};
    const captured = createCapturedIo(false);
    const runPromise = runCli([COMMAND_PERMA], {
      cwd: ws.root,
      env: { [ENV_VAR_CONFIG]: configPath },
      io: captured.io,
      registerSignalHandlers: (onSignal) => {
        signalHolder.trigger = onSignal;
        return () => {
          delete signalHolder.trigger;
        };
      },
    });

    await waitForCondition(() => server.hasConnection());
    await waitForCondition(() => captured.getStdout().includes("CONNECTED"));

    signalHolder.trigger?.(SIGNAL_SIGINT);
    const exitCode = await runPromise;

    expect(exitCode).toBe(CLI_EXIT_OK);
    const stdout = captured.getStdout();
    expect(stdout).toContain("Gemini");
    expect(stdout).toContain("No authentication");
    expect(stdout).toContain("dirpeek url --copy");
    expect(stdout).toContain("Unlatched cleanly.");
    expect(stdout).not.toContain(SAMPLE_EXISTING_SECRET);
  });

  it("fails fast in non-interactive mode when unconfigured without invoking Wrangler", async () => {
    const ws = await createTempWorkspace("dirpeek-perma-noninteractive-");
    tempWorkspaces.push(ws);
    const configDir = await makeTempDir();
    const configPath = path.join(configDir, CONFIG_FILE_NAME);
    let wranglerCalled = false;

    const captured = createCapturedIo(false);
    const exitCode = await runCli([COMMAND_PERMA, ws.root], {
      env: { [ENV_VAR_CONFIG]: configPath },
      io: captured.io,
      runWrangler: async () => {
        wranglerCalled = true;
        return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
      },
    });

    expect(exitCode).toBe(CLI_EXIT_ERROR);
    expect(wranglerCalled).toBe(false);
    expect(captured.getStderr()).toContain("dirpeek init --relay-url");
    expect(captured.getStderr()).toContain("DIRPEEK_RELAY_URL");
    expect(captured.getStderr()).toContain(RELAY_SECRET_ENV_VAR);
  });

  it("runs Cloudflare setup on choice 1 and stays latched immediately without exiting", async () => {
    const ws = await createTempWorkspace("dirpeek-perma-create-");
    tempWorkspaces.push(ws);
    const configDir = await makeTempDir();
    const configPath = path.join(configDir, CONFIG_FILE_NAME);
    const relayDir = await makeFakeRelayDir();
    const wranglerCalls: WranglerRunOptions[] = [];
    const copiedTexts: string[] = [];
    const latchedClients: RelayClientOptions[] = [];
    let stopCalledCount = ZERO;

    const runWrangler: WranglerRunner = async (options) => {
      wranglerCalls.push(options);
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_WHOAMI) {
        return { exitCode: CLI_EXIT_OK, stdout: "Logged in", stderr: "" };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_DEPLOY) {
        return {
          exitCode: CLI_EXIT_OK,
          stdout: `Deployed ${RELAY_WORKER_NAME}\n  ${SAMPLE_RELAY_URL}\n`,
          stderr: "",
        };
      }
      if (options.args[ZERO] === WRANGLER_SUBCOMMAND_SECRET) {
        return { exitCode: CLI_EXIT_OK, stdout: "Secret uploaded", stderr: "" };
      }
      return { exitCode: CLI_EXIT_ERROR, stdout: "", stderr: "Unexpected" };
    };

    const fetchImpl: FetchFunction = async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: HTTP_STATUS_OK,
        headers: { "Content-Type": "application/json" },
      });

    const fakeRelayClientFactory: RelayClientFactory = (options) => {
      latchedClients.push(options);
      return {
        wsUrl: buildRelayWebSocketUrl(options.relayUrl),
        getState: () => "connected",
        start: () => {
          queueMicrotask(() => {
            options.onConnected?.();
          });
        },
        stop: async () => {
          stopCalledCount += ONE;
        },
      };
    };

    const signalHolder: { trigger?: (signal: NodeJS.Signals) => void } = {};
    const captured = createCapturedIo(true);
    captured.stdin.end(`${PERMA_SETUP_CHOICE_CREATE}${NEWLINE_CHAR}`);

    const runPromise = runCli([COMMAND_PERMA, ws.root], {
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_DIR]: relayDir,
      },
      io: captured.io,
      runWrangler,
      fetchImpl,
      createRelayClient: fakeRelayClientFactory,
      copyToClipboard: async (text) => {
        copiedTexts.push(text);
        return { copied: true };
      },
      generateSecret: () => SAMPLE_SECRET,
      sleep: instantSleep,
      registerSignalHandlers: (onSignal) => {
        signalHolder.trigger = onSignal;
        return () => {
          delete signalHolder.trigger;
        };
      },
    });

    await waitForCondition(() => captured.getStdout().includes("CONNECTED"));
    expect(latchedClients.length).toBe(ONE);
    expect(latchedClients[ZERO]?.relayUrl).toBe(SAMPLE_RELAY_URL);
    expect(latchedClients[ZERO]?.secret).toBe(SAMPLE_SECRET);
    expect(latchedClients[ZERO]?.dispatcher.canonicalRoot).toBe(
      await fs.realpath(ws.root),
    );
    expect(copiedTexts).toEqual([`${SAMPLE_RELAY_URL}/mcp/${SAMPLE_SECRET}`]);
    expect(wranglerCalls.map((call) => call.args[ZERO])).toEqual([
      WRANGLER_SUBCOMMAND_WHOAMI,
      WRANGLER_SUBCOMMAND_DEPLOY,
      WRANGLER_SUBCOMMAND_SECRET,
    ]);

    signalHolder.trigger?.(SIGNAL_SIGINT);
    const exitCode = await runPromise;

    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(stopCalledCount).toBe(ONE);
    expect(await loadStoredConfig(configPath)).toEqual({
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
    });
    const stdout = captured.getStdout();
    expect(stdout).toContain("Permanent Cloudflare relay ready!");
    expect(stdout).toContain("Gemini");
    expect(stdout).toContain("No authentication");
    expect(stdout).toContain("dirpeek url --copy");
    expect(stdout).toContain("Unlatched cleanly.");
    expect(stdout).not.toContain(SAMPLE_SECRET);
    expect(captured.getStderr()).not.toContain(SAMPLE_SECRET);
  });

  it("saves existing relay on choice 2 and latches immediately onto the relay", async () => {
    const ws = await createTempWorkspace("dirpeek-perma-existing-");
    tempWorkspaces.push(ws);
    const configDir = await makeTempDir();
    const configPath = path.join(configDir, CONFIG_FILE_NAME);
    const server = await startLocalWsServer();
    const copiedTexts: string[] = [];

    const signalHolder: { trigger?: (signal: NodeJS.Signals) => void } = {};
    const captured = createCapturedIo(true);
    captured.stdin.end(
      [
        PERMA_SETUP_CHOICE_EXISTING,
        server.baseUrl,
        SAMPLE_EXISTING_SECRET,
        "",
      ].join(NEWLINE_CHAR),
    );

    const runPromise = runCli([COMMAND_PERMA, ws.root], {
      env: { [ENV_VAR_CONFIG]: configPath },
      io: captured.io,
      copyToClipboard: async (text) => {
        copiedTexts.push(text);
        return { copied: true };
      },
      registerSignalHandlers: (onSignal) => {
        signalHolder.trigger = onSignal;
        return () => {
          delete signalHolder.trigger;
        };
      },
    });

    await waitForCondition(() => server.hasConnection());
    await waitForCondition(() => captured.getStdout().includes("CONNECTED"));

    signalHolder.trigger?.(SIGNAL_SIGINT);
    const exitCode = await runPromise;

    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(await loadStoredConfig(configPath)).toEqual({
      relayUrl: server.baseUrl,
      secret: SAMPLE_EXISTING_SECRET,
    });
    expect(copiedTexts).toEqual([
      `${server.baseUrl}/mcp/${SAMPLE_EXISTING_SECRET}`,
    ]);
    expect(captured.getStdout()).toContain("Saved existing Cloudflare relay configuration.");
    expect(captured.getStdout()).toContain("Unlatched cleanly.");
    expect(captured.getStdout()).not.toContain(SAMPLE_EXISTING_SECRET);
    expect(captured.getStderr()).not.toContain(SAMPLE_EXISTING_SECRET);

    const badChoiceIo = createCapturedIo(true);
    badChoiceIo.stdin.end(`9${NEWLINE_CHAR}`);
    const badChoicePath = path.join(configDir, "bad-choice-config.json");
    const badChoiceCode = await runCli([COMMAND_PERMA, ws.root], {
      env: { [ENV_VAR_CONFIG]: badChoicePath },
      io: badChoiceIo.io,
    });
    expect(badChoiceCode).toBe(CLI_EXIT_ERROR);
    expect(badChoiceIo.getStderr()).toContain("Invalid choice");
  });
});

describe("dirpeek perma reset command", () => {
  it("requires confirmation interactively, cancels cleanly, and fails non-interactively without --yes", async () => {
    const configDir = await makeTempDir();
    const configPath = path.join(configDir, CONFIG_FILE_NAME);
    const cloudflaredPath = path.join(
      configDir,
      CLOUDFLARED_BIN_DIR_NAME,
      CLOUDFLARED_BINARY_NAME_POSIX,
    );
    await fs.mkdir(path.dirname(cloudflaredPath), { recursive: true });
    await fs.writeFile(cloudflaredPath, "fake-cloudflared", UTF8_ENCODING);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
    });

    let wranglerCalled = false;
    const mockWrangler: WranglerRunner = async () => {
      wranglerCalled = true;
      return { exitCode: CLI_EXIT_OK, stdout: "", stderr: "" };
    };

    const nonInteractiveIo = createCapturedIo(false);
    const nonInteractiveCode = await runCli(
      [COMMAND_PERMA, SUBCOMMAND_RESET],
      {
        env: { [ENV_VAR_CONFIG]: configPath },
        io: nonInteractiveIo.io,
        runWrangler: mockWrangler,
      },
    );
    expect(nonInteractiveCode).toBe(CLI_EXIT_ERROR);
    expect(nonInteractiveIo.getStderr()).toContain(FLAG_YES_LONG);
    expect(wranglerCalled).toBe(false);
    expect(await loadStoredConfig(configPath)).not.toBeNull();

    const cancelIo = createCapturedIo(true);
    cancelIo.stdin.end(`n${NEWLINE_CHAR}`);
    const cancelCode = await runCli([COMMAND_PERMA, SUBCOMMAND_RESET], {
      env: { [ENV_VAR_CONFIG]: configPath },
      io: cancelIo.io,
      runWrangler: mockWrangler,
    });
    expect(cancelCode).toBe(CLI_EXIT_OK);
    expect(cancelIo.getStdout()).toContain("Reset cancelled");
    expect(wranglerCalled).toBe(false);
    expect(await loadStoredConfig(configPath)).not.toBeNull();
    expect(await fs.readFile(cloudflaredPath, UTF8_ENCODING)).toBe(
      "fake-cloudflared",
    );
  });

  it("deletes remote Worker via package-relative relay dir, removes config.json, and preserves cloudflared", async () => {
    const unrelatedCwd = await makeTempDir();
    const configDir = await makeTempDir();
    const configPath = path.join(configDir, CONFIG_FILE_NAME);
    const cloudflaredPath = path.join(
      configDir,
      CLOUDFLARED_BIN_DIR_NAME,
      CLOUDFLARED_BINARY_NAME_POSIX,
    );
    await fs.mkdir(path.dirname(cloudflaredPath), { recursive: true });
    await fs.writeFile(cloudflaredPath, "managed-cloudflared-binary", UTF8_ENCODING);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
    });

    const calls: WranglerRunOptions[] = [];
    const runWrangler: WranglerRunner = async (options) => {
      calls.push(options);
      return {
        exitCode: CLI_EXIT_OK,
        stdout: `Successfully deleted ${RELAY_WORKER_NAME}`,
        stderr: "",
      };
    };

    const confirmIo = createCapturedIo(true);
    confirmIo.stdin.end(`y${NEWLINE_CHAR}`);
    const confirmCode = await runCli([COMMAND_PERMA, SUBCOMMAND_RESET], {
      cwd: unrelatedCwd,
      env: { [ENV_VAR_CONFIG]: configPath },
      io: confirmIo.io,
      runWrangler,
    });

    expect(confirmCode).toBe(CLI_EXIT_OK);
    expect(calls.length).toBe(ONE);
    expect(calls[ZERO]?.args).toEqual([
      WRANGLER_SUBCOMMAND_DELETE,
      WRANGLER_FLAG_NAME,
      RELAY_WORKER_NAME,
      WRANGLER_FLAG_FORCE,
    ]);
    expect(path.resolve(calls[ZERO]?.cwd ?? "")).not.toBe(
      path.resolve(unrelatedCwd),
    );
    const wranglerTomlStat = await fs.stat(
      path.join(calls[ZERO]?.cwd ?? "", WRANGLER_CONFIG_FILE_NAME),
    );
    expect(wranglerTomlStat.isFile()).toBe(true);

    expect(await loadStoredConfig(configPath)).toBeNull();
    expect(await fs.readFile(cloudflaredPath, UTF8_ENCODING)).toBe(
      "managed-cloudflared-binary",
    );
    expect(confirmIo.getStdout()).toContain("Permanent relay reset complete.");
    expect(confirmIo.getStdout()).toContain("Deleted");
    expect(confirmIo.getStdout()).toContain("Removed");
    expect(confirmIo.getStdout()).toContain("cloudflared");
  });

  it("supports --yes non-interactively, handles absent Worker/config gracefully, and reports real Wrangler failures", async () => {
    const configDir = await makeTempDir();
    const relayDir = await makeFakeRelayDir();
    const configPath = path.join(configDir, CONFIG_FILE_NAME);
    const cloudflaredPath = path.join(
      configDir,
      CLOUDFLARED_BIN_DIR_NAME,
      CLOUDFLARED_BINARY_NAME_POSIX,
    );
    await fs.mkdir(path.dirname(cloudflaredPath), { recursive: true });
    await fs.writeFile(cloudflaredPath, "keep-me", UTF8_ENCODING);
    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
    });

    const notFoundIo = createCapturedIo(false);
    const notFoundCode = await runCli(
      [COMMAND_PERMA, SUBCOMMAND_RESET, FLAG_YES_LONG],
      {
        env: {
          [ENV_VAR_CONFIG]: configPath,
          [ENV_VAR_RELAY_DIR]: relayDir,
        },
        io: notFoundIo.io,
        runWrangler: async () => ({
          exitCode: CLI_EXIT_ERROR,
          stdout: "",
          stderr: "workers.api.error.script_not_found [code: 10007]",
        }),
      },
    );

    expect(notFoundCode).toBe(CLI_EXIT_OK);
    expect(await loadStoredConfig(configPath)).toBeNull();
    expect(await fs.readFile(cloudflaredPath, UTF8_ENCODING)).toBe("keep-me");
    expect(notFoundIo.getStdout()).toContain("already absent");

    const alreadyCleanIo = createCapturedIo(false);
    const alreadyCleanCode = await runCli(
      [COMMAND_PERMA, SUBCOMMAND_RESET, FLAG_YES_SHORT],
      {
        env: {
          [ENV_VAR_CONFIG]: configPath,
          [ENV_VAR_RELAY_DIR]: relayDir,
        },
        io: alreadyCleanIo.io,
        runWrangler: async () => ({
          exitCode: CLI_EXIT_ERROR,
          stdout: "",
          stderr: "Could not find worker dirpeek-relay",
        }),
      },
    );
    expect(alreadyCleanCode).toBe(CLI_EXIT_OK);
    expect(alreadyCleanIo.getStdout()).toContain("already absent");
    expect(await fs.readFile(cloudflaredPath, UTF8_ENCODING)).toBe("keep-me");

    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
    });
    const errorIo = createCapturedIo(false);
    const errorCode = await runCli(
      [COMMAND_PERMA, SUBCOMMAND_RESET, FLAG_YES_LONG],
      {
        env: {
          [ENV_VAR_CONFIG]: configPath,
          [ENV_VAR_RELAY_DIR]: relayDir,
        },
        io: errorIo.io,
        runWrangler: async () => ({
          exitCode: CLI_EXIT_ERROR,
          stdout: "",
          stderr: "Authentication token expired",
        }),
      },
    );
    expect(errorCode).toBe(CLI_EXIT_ERROR);
    expect(errorIo.getStderr()).toContain("Failed to delete");
    expect(await loadStoredConfig(configPath)).not.toBeNull();
  });
});
