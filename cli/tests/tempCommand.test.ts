import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  HTTP_STATUS_OK,
  JSON_RPC_VERSION,
  MCP_METHOD_TOOLS_CALL,
  TOOL_READ_LINES,
} from "@dirpeek/shared";
import { parseCliArgs } from "../src/cli/args.js";
import {
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  COMMAND_TEMP,
  FLAG_HELP_LONG,
  FLAG_HELP_SHORT,
  FLAG_REVEAL,
  HOTKEY_COPY_LOWER,
  HOTKEY_COPY_UPPER,
  HOTKEY_CTRL_C,
  HOTKEY_REVEAL_LOWER,
  MASKED_SECRET_DISPLAY,
  SIGNAL_SIGINT,
} from "../src/cli/constants.js";
import { CliConfigError, CliUsageError } from "../src/cli/errors.js";
import { runCli } from "../src/cli/run.js";
import type { RawModeCapableStream } from "../src/cli/sessionHotkeys.js";
import type { CliIo } from "../src/cli/types.js";
import { NEWLINE_CHAR, ONE, ZERO } from "../src/constants.js";
import {
  CLOUDFLARED_DOWNLOAD_TIMEOUT_MS,
  TEMP_SESSION_TOKEN_PLACEHOLDER,
} from "../src/temp/cloudflaredConstants.js";
import type {
  QuickTunnelExitInfo,
  QuickTunnelRunner,
} from "../src/temp/cloudflaredTypes.js";
import {
  createTempWorkspace,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const SAMPLE_TUNNEL_URL = "https://amber-meadow-99.trycloudflare.com";
const SAMPLE_SESSION_TOKEN =
  "f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f";
const READABLE_CONTENT = "TEMP_MODE_VISIBLE_LINE_77";
const SECRET_ENV_CONTENT = "SUPER_SECRET_ENV=never-leak-me";
const RPC_ID_ONE = 1;
const RPC_ID_TWO = 2;
const RPC_ID_THREE = 3;
const LINE_ONE = 1;
const TWO = 2;
const EXPECTED_DOWNLOAD_TIMEOUT_MS = 180000;
const WAIT_TIMEOUT_MS = 3000;
const POLL_INTERVAL_MS = 10;

interface CapturedIo {
  readonly io: CliIo;
  readonly stdin: PassThrough;
  readonly rawModeTransitions: boolean[];
  getStdout(): string;
  getStderr(): string;
}

const tempWorkspaces: TempWorkspace[] = [];

function createCapturedIo(
  isInteractive: boolean = false,
  withRawMode: boolean = false,
): CapturedIo {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const rawModeTransitions: boolean[] = [];

  if (withRawMode) {
    const rawStdin = stdin as RawModeCapableStream;
    rawStdin.isRaw = false;
    rawStdin.setRawMode = (mode: boolean) => {
      rawModeTransitions.push(mode);
      rawStdin.isRaw = mode;
      return rawStdin;
    };
  }

  stdout.on("data", (chunk: Buffer | string) => {
    stdoutChunks.push(chunk.toString());
  });
  stderr.on("data", (chunk: Buffer | string) => {
    stderrChunks.push(chunk.toString());
  });

  return {
    io: { stdin, stdout, stderr, isInteractive },
    stdin,
    rawModeTransitions,
    getStdout(): string {
      return stdoutChunks.join("");
    },
    getStderr(): string {
      return stderrChunks.join("");
    },
  };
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

afterEach(async () => {
  while (tempWorkspaces.length > ZERO) {
    const ws = tempWorkspaces.pop();
    if (ws !== undefined) {
      await ws.cleanup();
    }
  }
});

describe("dirpeek temp argument parsing and help", () => {
  it("parses temp, directory, --reveal, and --help flags cleanly", () => {
    expect(parseCliArgs([COMMAND_TEMP])).toEqual({
      kind: "temp",
      reveal: false,
    });
    expect(parseCliArgs([COMMAND_TEMP, "./sub"])).toEqual({
      kind: "temp",
      directory: "./sub",
      reveal: false,
    });
    expect(parseCliArgs([COMMAND_TEMP, FLAG_REVEAL])).toEqual({
      kind: "temp",
      reveal: true,
    });
    expect(parseCliArgs([COMMAND_TEMP, FLAG_REVEAL, "./sub"])).toEqual({
      kind: "temp",
      directory: "./sub",
      reveal: true,
    });
    expect(parseCliArgs([COMMAND_TEMP, "./sub", FLAG_REVEAL])).toEqual({
      kind: "temp",
      directory: "./sub",
      reveal: true,
    });
    expect(parseCliArgs([COMMAND_TEMP, FLAG_HELP_LONG])).toEqual({
      kind: "temp_help",
    });
    expect(parseCliArgs([COMMAND_TEMP, FLAG_HELP_SHORT])).toEqual({
      kind: "temp_help",
    });
  });

  it("rejects unknown flags and extra positional arguments for temp", () => {
    expect(() => parseCliArgs([COMMAND_TEMP, "--bad"])).toThrow(CliUsageError);
    expect(() => parseCliArgs([COMMAND_TEMP, "dir-a", "dir-b"])).toThrow(
      CliUsageError,
    );
  });

  it("renders help for dirpeek temp", async () => {
    const captured = createCapturedIo(false);
    expect(await runCli([COMMAND_TEMP, FLAG_HELP_LONG], { io: captured.io })).toBe(
      CLI_EXIT_OK,
    );
    expect(captured.getStdout()).toContain("dirpeek temp [directory]");
    expect(captured.getStdout()).toContain(FLAG_REVEAL);
  });
});

describe("dirpeek temp end-to-end with real loopback HTTP server", () => {
  it("copies real URL, masks stdout by default, serves real MCP requests with safe audit logs, and cleans up on SIGINT", async () => {
    const ws = await createTempWorkspace(`dirpeek-temp-${SAMPLE_SESSION_TOKEN}-`);
    tempWorkspaces.push(ws);
    await writeWorkspaceFile(ws.root, "notes.txt", `${READABLE_CONTENT}${NEWLINE_CHAR}`);
    await writeWorkspaceFile(ws.root, ".env", `${SECRET_ENV_CONTENT}${NEWLINE_CHAR}`);

    const copiedTexts: string[] = [];
    let capturedLocalBaseUrl = "";
    let tunnelStopCount = ZERO;

    const mockTunnelRunner: QuickTunnelRunner = async (options) => {
      capturedLocalBaseUrl = options.localBaseUrl;
      expect(options.localBaseUrl).not.toContain(SAMPLE_SESSION_TOKEN);
      return {
        publicUrl: SAMPLE_TUNNEL_URL,
        stop: async () => {
          tunnelStopCount += ONE;
        },
      };
    };

    const signalHolder: { trigger?: (signal: NodeJS.Signals) => void } = {};
    const captured = createCapturedIo(false);

    const runPromise = runCli([COMMAND_TEMP, ws.root, "--name=Notes"], {
      io: captured.io,
      ensureCloudflared: async () => ({
        binaryPath: "/managed/cloudflared",
        source: "managed",
      }),
      startQuickTunnel: mockTunnelRunner,
      copyToClipboard: async (text) => {
        copiedTexts.push(text);
        return { copied: true };
      },
      generateSecret: () => SAMPLE_SESSION_TOKEN,
      registerSignalHandlers: (onSignal) => {
        signalHolder.trigger = onSignal;
        return () => {
          delete signalHolder.trigger;
        };
      },
    });

    await waitForCondition(
      () => captured.getStdout().includes("How to connect:"),
    );

    const expectedPublicMcpUrl = `${SAMPLE_TUNNEL_URL}/mcp/${SAMPLE_SESSION_TOKEN}`;
    expect(copiedTexts).toEqual([expectedPublicMcpUrl]);

    const localMcpUrl = `${capturedLocalBaseUrl}/mcp/${SAMPLE_SESSION_TOKEN}`;
    const readResponse = await fetch(localMcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: JSON_RPC_VERSION,
        id: RPC_ID_ONE,
        method: MCP_METHOD_TOOLS_CALL,
        params: {
          name: TOOL_READ_LINES,
          arguments: {
            workspace: "notes",
            items: [{ path: "notes.txt", startLine: LINE_ONE, endLine: LINE_ONE }],
          },
        },
      }),
    });
    expect(readResponse.status).toBe(HTTP_STATUS_OK);
    const readJson = await readResponse.json();
    expect(JSON.stringify(readJson)).toContain(READABLE_CONTENT);

    const envResponse = await fetch(localMcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: JSON_RPC_VERSION,
        id: RPC_ID_TWO,
        method: MCP_METHOD_TOOLS_CALL,
        params: {
          name: TOOL_READ_LINES,
          arguments: {
            items: [{ path: ".env", startLine: LINE_ONE, endLine: LINE_ONE }],
          },
        },
      }),
    });
    expect(envResponse.status).toBe(HTTP_STATUS_OK);
    const envJson = await envResponse.json();
    expect(JSON.stringify(envJson)).not.toContain(SECRET_ENV_CONTENT);

    await fetch(localMcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: JSON_RPC_VERSION,
        id: RPC_ID_THREE,
        method: MCP_METHOD_TOOLS_CALL,
        params: {
          name: TOOL_READ_LINES,
          arguments: {
            items: [{ path: `${SAMPLE_SESSION_TOKEN}.txt` }],
          },
        },
      }),
    });

    await waitForCondition(
      () =>
        captured.getStdout().includes("notes.txt:1-1") &&
        captured.getStdout().includes(".env:1-1") &&
        captured.getStdout().includes(`${MASKED_SECRET_DISPLAY}.txt`),
    );

    signalHolder.trigger?.(SIGNAL_SIGINT);
    signalHolder.trigger?.(SIGNAL_SIGINT);
    const exitCode = await runPromise;

    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(tunnelStopCount).toBe(ONE);

    await expect(fetch(`${capturedLocalBaseUrl}/health`)).rejects.toThrow();

    const stdout = captured.getStdout();
    const stderr = captured.getStderr();
    expect(stdout).toContain(`${SAMPLE_TUNNEL_URL}/mcp/${TEMP_SESSION_TOKEN_PLACEHOLDER}`);
    expect(stdout).toContain("Workspace: Notes");
    expect(stdout).toContain("Tools:     tree, search, read_lines, git_diff, outline, workspaces");
    expect(stdout).toContain("Gemini");
    expect(stdout).toContain("ChatGPT");
    expect(stdout).toContain("No authentication");
    expect(stdout).toContain("[c] copy URL | [r] reveal URL | [Ctrl+C] stop and kill link");
    expect(stdout).toContain("Temporary link closed and unlatched cleanly.");
    expect(stdout).toContain("closing temporary tunnel and unlatching");
    expect(stdout).toContain(`dirpeek-temp-${MASKED_SECRET_DISPLAY}-`);
    expect(stdout).not.toContain(SAMPLE_SESSION_TOKEN);
    expect(stdout).not.toContain(READABLE_CONTENT);
    expect(stdout).not.toContain(SECRET_ENV_CONTENT);
    expect(stderr).not.toContain(SAMPLE_SESSION_TOKEN);
  });

  it("prints the full URL only when --reveal is passed and guides to --reveal when clipboard fails", async () => {
    const ws = await createTempWorkspace("dirpeek-temp-reveal-");
    tempWorkspaces.push(ws);

    const noRevealSignals: { trigger?: (signal: NodeJS.Signals) => void } = {};
    const noRevealIo = createCapturedIo(false);
    const noRevealPromise = runCli([COMMAND_TEMP, ws.root], {
      io: noRevealIo.io,
      ensureCloudflared: async () => ({
        binaryPath: "/managed/cloudflared",
        source: "managed",
      }),
      startQuickTunnel: async () => ({
        publicUrl: SAMPLE_TUNNEL_URL,
        stop: async () => undefined,
      }),
      copyToClipboard: async () => ({ copied: false }),
      generateSecret: () => SAMPLE_SESSION_TOKEN,
      registerSignalHandlers: (onSignal) => {
        noRevealSignals.trigger = onSignal;
        return () => undefined;
      },
    });
    await waitForCondition(() =>
      noRevealIo.getStdout().includes("How to connect:"),
    );
    noRevealSignals.trigger?.(SIGNAL_SIGINT);
    expect(await noRevealPromise).toBe(CLI_EXIT_OK);
    expect(noRevealIo.getStdout()).toContain("dirpeek temp --reveal");
    expect(noRevealIo.getStdout()).not.toContain(SAMPLE_SESSION_TOKEN);

    const revealSignals: { trigger?: (signal: NodeJS.Signals) => void } = {};
    const revealIo = createCapturedIo(false);
    const revealPromise = runCli([COMMAND_TEMP, FLAG_REVEAL, ws.root], {
      io: revealIo.io,
      ensureCloudflared: async () => ({
        binaryPath: "/managed/cloudflared",
        source: "managed",
      }),
      startQuickTunnel: async () => ({
        publicUrl: SAMPLE_TUNNEL_URL,
        stop: async () => undefined,
      }),
      copyToClipboard: async () => ({ copied: false }),
      generateSecret: () => SAMPLE_SESSION_TOKEN,
      registerSignalHandlers: (onSignal) => {
        revealSignals.trigger = onSignal;
        return () => undefined;
      },
    });
    await waitForCondition(() =>
      revealIo.getStdout().includes("How to connect:"),
    );
    revealSignals.trigger?.(SIGNAL_SIGINT);
    expect(await revealPromise).toBe(CLI_EXIT_OK);
    expect(revealIo.getStdout()).toContain(
      `${SAMPLE_TUNNEL_URL}/mcp/${SAMPLE_SESSION_TOKEN}`,
    );
  });

  it("stops the local HTTP server and exits 1 when tunnel startup fails or crashes unexpectedly", async () => {
    const ws = await createTempWorkspace("dirpeek-temp-fail-");
    tempWorkspaces.push(ws);

    let failedServerBaseUrl = "";
    const startupFailIo = createCapturedIo(false);
    const startupFailCode = await runCli([COMMAND_TEMP, ws.root], {
      io: startupFailIo.io,
      ensureCloudflared: async () => ({
        binaryPath: "/managed/cloudflared",
        source: "managed",
      }),
      startQuickTunnel: async (options) => {
        failedServerBaseUrl = options.localBaseUrl;
        const healthResponse = await fetch(`${options.localBaseUrl}/health`);
        expect(healthResponse.status).toBe(HTTP_STATUS_OK);
        throw new CliConfigError(
          `Tunnel startup failed leaking ${SAMPLE_SESSION_TOKEN}`,
        );
      },
      generateSecret: () => SAMPLE_SESSION_TOKEN,
      registerSignalHandlers: () => () => undefined,
    });

    expect(startupFailCode).toBe(CLI_EXIT_ERROR);
    expect(startupFailIo.getStderr()).toContain("Tunnel startup failed");
    expect(startupFailIo.getStderr()).toContain(MASKED_SECRET_DISPLAY);
    expect(startupFailIo.getStderr()).not.toContain(SAMPLE_SESSION_TOKEN);
    await expect(fetch(`${failedServerBaseUrl}/health`)).rejects.toThrow();

    let crashServerBaseUrl = "";
    let triggerCrash: ((info: QuickTunnelExitInfo) => void) | undefined;
    const crashIo = createCapturedIo(false);
    const crashPromise = runCli([COMMAND_TEMP, ws.root], {
      io: crashIo.io,
      ensureCloudflared: async () => ({
        binaryPath: "/managed/cloudflared",
        source: "managed",
      }),
      startQuickTunnel: async (options) => {
        crashServerBaseUrl = options.localBaseUrl;
        triggerCrash = options.onUnexpectedExit;
        return {
          publicUrl: SAMPLE_TUNNEL_URL,
          stop: async () => undefined,
        };
      },
      copyToClipboard: async () => ({ copied: true }),
      generateSecret: () => SAMPLE_SESSION_TOKEN,
      registerSignalHandlers: () => () => undefined,
    });

    await waitForCondition(() => crashIo.getStdout().includes("How to connect:"));
    const liveHealth = await fetch(`${crashServerBaseUrl}/health`);
    expect(liveHealth.status).toBe(HTTP_STATUS_OK);

    triggerCrash?.({
      exitCode: CLI_EXIT_ERROR,
      signal: null,
      stderrTail: `edge dropped ${SAMPLE_SESSION_TOKEN}`,
    });

    expect(await crashPromise).toBe(CLI_EXIT_ERROR);
    expect(crashIo.getStderr()).toContain("Temporary tunnel exited unexpectedly");
    expect(crashIo.getStderr()).toContain(MASKED_SECRET_DISPLAY);
    expect(crashIo.getStderr()).not.toContain(SAMPLE_SESSION_TOKEN);
    await expect(fetch(`${crashServerBaseUrl}/health`)).rejects.toThrow();
  });

  it("supports live c, r, and Ctrl+C hotkeys in interactive mode and restores TTY raw mode", async () => {
    expect(CLOUDFLARED_DOWNLOAD_TIMEOUT_MS).toBe(EXPECTED_DOWNLOAD_TIMEOUT_MS);

    const ws = await createTempWorkspace("dirpeek-temp-hotkeys-");
    tempWorkspaces.push(ws);

    const copiedTexts: string[] = [];
    let failNextCopy = false;
    let capturedLocalBaseUrl = "";
    let tunnelStopCount = ZERO;

    const captured = createCapturedIo(true, true);
    const runPromise = runCli([COMMAND_TEMP, ws.root], {
      io: captured.io,
      ensureCloudflared: async () => ({
        binaryPath: "/managed/cloudflared",
        source: "managed",
      }),
      startQuickTunnel: async (options) => {
        capturedLocalBaseUrl = options.localBaseUrl;
        return {
          publicUrl: SAMPLE_TUNNEL_URL,
          stop: async () => {
            tunnelStopCount += ONE;
          },
        };
      },
      copyToClipboard: async (text) => {
        copiedTexts.push(text);
        if (failNextCopy) {
          return { copied: false };
        }
        return { copied: true };
      },
      generateSecret: () => SAMPLE_SESSION_TOKEN,
      registerSignalHandlers: () => () => undefined,
    });

    await waitForCondition(() =>
      captured.getStdout().includes("[c] copy URL | [r] reveal URL | [Ctrl+C] stop and kill link"),
    );

    const expectedPublicMcpUrl = `${SAMPLE_TUNNEL_URL}/mcp/${SAMPLE_SESSION_TOKEN}`;
    expect(captured.rawModeTransitions).toEqual([true]);
    expect(copiedTexts).toEqual([expectedPublicMcpUrl]);
    expect(captured.getStdout()).not.toContain(SAMPLE_SESSION_TOKEN);

    captured.stdin.write("\u001b[C");
    await delay(POLL_INTERVAL_MS);
    expect(copiedTexts.length).toBe(ONE);

    captured.stdin.write(HOTKEY_COPY_LOWER);
    await waitForCondition(() =>
      captured.getStdout().includes("Copied one-time MCP URL"),
    );
    expect(copiedTexts).toEqual([expectedPublicMcpUrl, expectedPublicMcpUrl]);
    expect(captured.getStdout()).not.toContain(SAMPLE_SESSION_TOKEN);

    failNextCopy = true;
    captured.stdin.write(HOTKEY_COPY_UPPER);
    await waitForCondition(() =>
      captured.getStdout().includes("Press [r] to reveal the full URL."),
    );
    expect(copiedTexts.length).toBe(ONE + TWO);
    expect(captured.getStdout()).not.toContain(SAMPLE_SESSION_TOKEN);

    captured.stdin.write(HOTKEY_REVEAL_LOWER);
    await waitForCondition(() =>
      captured.getStdout().includes(expectedPublicMcpUrl),
    );

    captured.stdin.write(HOTKEY_CTRL_C);
    const exitCode = await runPromise;

    expect(exitCode).toBe(CLI_EXIT_OK);
    expect(tunnelStopCount).toBe(ONE);
    expect(captured.rawModeTransitions).toEqual([true, false]);
    expect(captured.getStdout()).toContain("Temporary link closed and unlatched cleanly.");
    await expect(fetch(`${capturedLocalBaseUrl}/health`)).rejects.toThrow();
  });
});
