import fs from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import {
  HEADER_DIRPEEK_ASSIGNED_WORKSPACE,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_UNAUTHORIZED,
  INVALID_PARAMS,
  JSON_RPC_VERSION,
  MCP_METHOD_INITIALIZED_NOTIFICATION,
  MCP_METHOD_TOOLS_CALL,
  RELAY_ENVELOPE_MCP_REQUEST,
  RELAY_SECRET_ENV_VAR,
  SERVER_NAME,
  SERVER_VERSION,
  TOOL_READ_LINES,
  WS_CLOSE_REASON_REPLACED,
  WS_CLOSE_REPLACED_BY_NEW_SESSION,
  WS_CLOSE_WORKSPACE_NAME_CONFLICT,
  type RelayRequestEnvelope,
} from "@dirpeek/shared";
import { parseCliArgs } from "../src/cli/args.js";
import { loadStoredConfig } from "../src/cli/config.js";
import {
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  COMMAND_PERMA,
  CONFIG_FILE_NAME,
  ENV_VAR_CONFIG,
  ENV_VAR_RELAY_URL,
  FLAG_GENERATE_SECRET,
  FLAG_HELP_LONG,
  FLAG_HELP_SHORT,
  FLAG_RELAY_URL,
  FLAG_SECRET,
  FLAG_VERSION_LONG,
  FLAG_VERSION_SHORT,
  HOTKEY_CTRL_C,
  MASKED_SECRET_DISPLAY,
  SIGNAL_SIGINT,
} from "../src/cli/constants.js";
import { CliUsageError } from "../src/cli/errors.js";
import { formatAuditLine, formatStartupBanner, redactSecretFromText } from "../src/cli/format.js";
import { runCli } from "../src/cli/run.js";
import type { CliIo } from "../src/cli/types.js";
import { NEWLINE_CHAR, ONE, UTF8_ENCODING, ZERO } from "../src/constants.js";
import type { RelayAuditEvent } from "../src/relay/types.js";
import {
  createTempWorkspace,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const LOCALHOST_HOST = "127.0.0.1";
const EPHEMERAL_PORT = 0;
const TEST_SECRET = "cli-integration-secret-token-9876543210";
const SPECIAL_SECRET = "private+key=123";
const ENCODED_SECRET = encodeURIComponent(SPECIAL_SECRET);
const TEST_RELAY_URL = "https://dirpeek-relay.example.workers.dev";
const EXPECTED_GENERATED_HEX_LENGTH = 64;
const SAMPLE_RESPONSE_BYTES = 154;
const SAMPLE_DURATION_MS = 7;
const SAMPLE_ERROR_BYTES = 64;
const SAMPLE_ERROR_MS = 2;
const RPC_ID_ONE = 1;
const RPC_ID_TWO = 2;
const LINE_ONE = 1;
const WAIT_TIMEOUT_MS = 3000;
const POLL_INTERVAL_MS = 10;
const READABLE_CONTENT = "UNIQUE_VISIBLE_FILE_LINE_42";
const SECRET_ENV_CONTENT = "TOP_SECRET_VALUE=never-print-this";

interface CapturedIo {
  readonly io: CliIo;
  readonly stdin: PassThrough;
  getStdout(): string;
  getStderr(): string;
}

const tempDirs: string[] = [];
const tempWorkspaces: TempWorkspace[] = [];
const activeHttpServers: http.Server[] = [];
const activeWsServers: WebSocketServer[] = [];

function createCapturedIo(isInteractive: boolean = false): CapturedIo {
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
    io: {
      stdin,
      stdout,
      stderr,
      isInteractive,
    },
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dirpeek-cli-test-"));
  tempDirs.push(dir);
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
  while (activeHttpServers.length > ZERO) {
    const server = activeHttpServers.pop();
    if (server !== undefined) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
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

describe("CLI argument parsing", () => {
  it("parses bare menu, help, version, init, and perma commands", () => {
    expect(parseCliArgs([])).toEqual({ kind: "menu" });
    expect(parseCliArgs([COMMAND_PERMA, "./workspace"])).toEqual({
      kind: "perma",
      directory: "./workspace",
    });
    expect(parseCliArgs([FLAG_HELP_LONG])).toEqual({ kind: "help" });
    expect(parseCliArgs([FLAG_HELP_SHORT])).toEqual({ kind: "help" });
    expect(parseCliArgs(["help"])).toEqual({ kind: "help" });
    expect(parseCliArgs([FLAG_VERSION_LONG])).toEqual({ kind: "version" });
    expect(parseCliArgs([FLAG_VERSION_SHORT])).toEqual({ kind: "version" });
    expect(parseCliArgs(["init", FLAG_HELP_LONG])).toEqual({
      kind: "init_help",
    });
    expect(
      parseCliArgs([
        "init",
        FLAG_RELAY_URL,
        TEST_RELAY_URL,
        FLAG_SECRET,
        TEST_SECRET,
      ]),
    ).toEqual({
      kind: "init",
      relayUrl: TEST_RELAY_URL,
      secret: TEST_SECRET,
      generateSecret: false,
    });
    expect(
      parseCliArgs([
        "init",
        `${FLAG_RELAY_URL}=${TEST_RELAY_URL}`,
        FLAG_GENERATE_SECRET,
      ]),
    ).toEqual({
      kind: "init",
      relayUrl: TEST_RELAY_URL,
      generateSecret: true,
    });
  });

  it("rejects conflicting flags, unknown options, and unrecognized top-level arguments", () => {
    expect(() =>
      parseCliArgs([
        "init",
        FLAG_RELAY_URL,
        TEST_RELAY_URL,
        FLAG_SECRET,
        TEST_SECRET,
        FLAG_GENERATE_SECRET,
      ]),
    ).toThrow(CliUsageError);
    expect(() => parseCliArgs(["--unknown"])).toThrow(CliUsageError);
    expect(() => parseCliArgs(["./workspace"])).toThrow(CliUsageError);
    expect(() => parseCliArgs(["foo"])).toThrow(CliUsageError);
    expect(() => parseCliArgs(["dir-one", "dir-two"])).toThrow(CliUsageError);
    try {
      parseCliArgs(["./some-dir"]);
    } catch (error) {
      expect((error as Error).message).toContain("dirpeek temp [directory]");
      expect((error as Error).message).toContain("dirpeek perma [directory]");
    }
    expect(() => parseCliArgs(["init", "--bad-flag"])).toThrow(CliUsageError);
    expect(() => parseCliArgs(["init", "positional"])).toThrow(CliUsageError);
    expect(() => parseCliArgs(["init", FLAG_RELAY_URL])).toThrow(CliUsageError);
  });
});

describe("CLI startup banner and live audit formatter", () => {
  it("redacts secrets before sanitizing control characters", () => {
    const secret = "token\nwith-newline";
    expect(redactSecretFromText(`reason=${secret}`, secret)).toBe(
      `reason=${MASKED_SECRET_DISPLAY}`,
    );
  });

  it("removes terminal controls from remote audit metadata", () => {
    const formatted = formatAuditLine({
      timestamp: "2026-12-13T15:04:05.000Z",
      requestId: "req-controls",
      method: "remote\u001b[2J\r\nmethod",
      summary: "path\u0007\u009b\u2028\u2029summary",
      responseBytes: ZERO,
      durationMs: ZERO,
      status: "ok",
      isNotification: false,
    });
    expect(formatted).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
    expect(formatted).toContain("summary");
  });

  it("formats single-line audit entries and startup banners without leaking secrets or file contents", () => {
    const readEvent: RelayAuditEvent = {
      timestamp: "2026-12-13T15:04:05.000Z",
      requestId: "req-1",
      method: MCP_METHOD_TOOLS_CALL,
      toolName: TOOL_READ_LINES,
      summary: "src/app.ts:1-20\ninjected-line",
      responseBytes: SAMPLE_RESPONSE_BYTES,
      durationMs: SAMPLE_DURATION_MS,
      status: "ok",
      isNotification: false,
    };

    const formattedRead = formatAuditLine(readEvent);
    expect(formattedRead.includes(NEWLINE_CHAR)).toBe(false);
    expect(formattedRead).toContain("[15:04:05] OK ");
    expect(formattedRead).toContain(TOOL_READ_LINES);
    expect(formattedRead).toContain("src/app.ts:1-20 injected-line");
    expect(formattedRead).toContain(`${SAMPLE_RESPONSE_BYTES}B`);
    expect(formattedRead).toContain(`${SAMPLE_DURATION_MS}ms`);
    expect(formattedRead).not.toContain(TEST_SECRET);
    expect(formattedRead).not.toContain(READABLE_CONTENT);

    const errorEvent: RelayAuditEvent = {
      timestamp: "2026-12-13T15:04:06.000Z",
      requestId: "req-2",
      method: MCP_METHOD_TOOLS_CALL,
      toolName: TOOL_READ_LINES,
      summary: ".env:1-1",
      responseBytes: SAMPLE_ERROR_BYTES,
      durationMs: SAMPLE_ERROR_MS,
      status: "error",
      errorCode: INVALID_PARAMS,
      isNotification: false,
    };

    const formattedError = formatAuditLine(errorEvent);
    expect(formattedError).toContain("[15:04:06] ERR");
    expect(formattedError).toContain(`code=${INVALID_PARAMS}`);
    expect(formattedError).not.toContain(SECRET_ENV_CONTENT);

    const notifyEvent: RelayAuditEvent = {
      timestamp: "2026-12-13T15:04:07.000Z",
      requestId: "req-3",
      method: MCP_METHOD_INITIALIZED_NOTIFICATION,
      summary: "",
      responseBytes: ZERO,
      durationMs: ZERO,
      status: "ok",
      isNotification: true,
    };

    const formattedNotify = formatAuditLine(notifyEvent);
    expect(formattedNotify).toContain(MCP_METHOD_INITIALIZED_NOTIFICATION);
    expect(formattedNotify).toContain("(notify)");

    const banner = formatStartupBanner({
      canonicalRoot: "/tmp/sample-project",
      workspaceName: "sample-project",
      relayUrl: TEST_RELAY_URL,
      wsUrl: "wss://dirpeek-relay.example.workers.dev/ws",
    });
    expect(banner).toContain(`${SERVER_NAME} v${SERVER_VERSION}`);
    expect(banner).toContain("strictly read-only");
    expect(banner).toContain("/tmp/sample-project");
    expect(banner).toContain(MASKED_SECRET_DISPLAY);
    expect(banner).toContain("/mcp/<DIRPEEK_SECRET>");
    expect(banner).toContain("Ctrl+C");
    expect(banner).toContain("Other permanent sessions stay active.");
    expect(banner).not.toContain(TEST_SECRET);
  });
});

describe("CLI commands and process lifecycle", () => {
  it("prints bare command menu, help, and version cleanly without requiring config", async () => {
    const dir = await makeTempDir();
    const missingConfigPath = path.join(dir, "does-not-exist.json");
    const menuIo = createCapturedIo();
    const menuCode = await runCli([], {
      io: menuIo.io,
      cwd: dir,
      env: { [ENV_VAR_CONFIG]: missingConfigPath },
    });
    expect(menuCode).toBe(CLI_EXIT_OK);
    expect(menuIo.getStderr()).toBe("");
    const menuOutput = menuIo.getStdout();
    expect(menuOutput).toContain("dirpeek temp");
    expect(menuOutput).toContain("dirpeek perma");
    expect(menuOutput).toContain("dirpeek perma reset");
    expect(menuOutput).toContain("dirpeek setup");
    expect(menuOutput).toContain("dirpeek url");
    expect(menuOutput).toContain("dirpeek init");
    expect(menuOutput).toContain(FLAG_HELP_LONG);
    expect(menuOutput).toContain(FLAG_VERSION_LONG);

    const helpIo = createCapturedIo();
    const helpCode = await runCli([FLAG_HELP_LONG], { io: helpIo.io });
    expect(helpCode).toBe(CLI_EXIT_OK);
    expect(helpIo.getStdout()).toContain("dirpeek temp [directory]");
    expect(helpIo.getStdout()).toContain("dirpeek perma [directory]");
    expect(helpIo.getStdout()).toContain("dirpeek perma reset");
    expect(helpIo.getStdout()).toContain("dirpeek init");

    const versionIo = createCapturedIo();
    const versionCode = await runCli([FLAG_VERSION_LONG], { io: versionIo.io });
    expect(versionCode).toBe(CLI_EXIT_OK);
    expect(versionIo.getStdout().trim()).toBe(`${SERVER_NAME} v${SERVER_VERSION}`);
  });

  it("runs dirpeek init in non-interactive and interactive modes without leaking secrets", async () => {
    const dir = await makeTempDir();
    const configPath = path.join(dir, CONFIG_FILE_NAME);

    const missingFlagsIo = createCapturedIo(false);
    const missingCode = await runCli(["init"], {
      io: missingFlagsIo.io,
      env: { [ENV_VAR_CONFIG]: configPath },
    });
    expect(missingCode).toBe(CLI_EXIT_ERROR);
    expect(missingFlagsIo.getStderr()).toContain("--relay-url");

    const explicitIo = createCapturedIo(false);
    const explicitCode = await runCli(
      ["init", FLAG_RELAY_URL, `${TEST_RELAY_URL}/`, FLAG_SECRET, TEST_SECRET],
      {
        io: explicitIo.io,
        env: { [ENV_VAR_CONFIG]: configPath },
      },
    );
    expect(explicitCode).toBe(CLI_EXIT_OK);
    expect(explicitIo.getStdout()).toContain(configPath);
    expect(explicitIo.getStdout()).toContain(`${TEST_RELAY_URL}/mcp/<DIRPEEK_SECRET>`);
    expect(explicitIo.getStdout()).not.toContain(TEST_SECRET);

    const loadedExplicit = await loadStoredConfig(configPath);
    expect(loadedExplicit).toEqual({
      relayUrl: TEST_RELAY_URL,
      secret: TEST_SECRET,
    });

    const generatedIo = createCapturedIo(false);
    const generatedCode = await runCli(
      ["init", FLAG_RELAY_URL, TEST_RELAY_URL, FLAG_GENERATE_SECRET],
      {
        io: generatedIo.io,
        env: { [ENV_VAR_CONFIG]: configPath },
      },
    );
    expect(generatedCode).toBe(CLI_EXIT_OK);
    const loadedGenerated = await loadStoredConfig(configPath);
    expect(loadedGenerated).not.toBeNull();
    expect(loadedGenerated?.secret.length).toBe(EXPECTED_GENERATED_HEX_LENGTH);
    expect(generatedIo.getStdout()).toContain("wrangler secret put DIRPEEK_SECRET");
    expect(generatedIo.getStdout()).not.toContain(loadedGenerated?.secret ?? "");

    const promptedUrlPath = path.join(dir, "prompted-url-config.json");
    const promptedUrlIo = createCapturedIo(true);
    promptedUrlIo.stdin.end(`${TEST_RELAY_URL}${NEWLINE_CHAR}`);
    const promptedUrlCode = await runCli(["init", FLAG_GENERATE_SECRET], {
      io: promptedUrlIo.io,
      env: { [ENV_VAR_CONFIG]: promptedUrlPath },
    });
    expect(promptedUrlCode).toBe(CLI_EXIT_OK);
    const promptedConfig = await loadStoredConfig(promptedUrlPath);
    expect(promptedConfig?.secret).toMatch(/^[0-9a-f]+$/);
    expect(promptedConfig?.secret.length).toBe(EXPECTED_GENERATED_HEX_LENGTH);
    expect(promptedUrlIo.getStdout()).not.toContain(promptedConfig?.secret ?? "");

    const interactivePath = path.join(dir, "interactive-config.json");
    const interactiveIo = createCapturedIo(true);
    interactiveIo.stdin.write(`${TEST_RELAY_URL}${NEWLINE_CHAR}${NEWLINE_CHAR}`);
    interactiveIo.stdin.end();
    const interactiveCode = await runCli(["init"], {
      io: interactiveIo.io,
      env: { [ENV_VAR_CONFIG]: interactivePath },
    });
    expect(interactiveCode).toBe(CLI_EXIT_OK);
    const loadedInteractive = await loadStoredConfig(interactivePath);
    expect(loadedInteractive?.relayUrl).toBe(TEST_RELAY_URL);
    expect(loadedInteractive?.secret.length).toBe(EXPECTED_GENERATED_HEX_LENGTH);

    const eofUrlPath = path.join(dir, "eof-url-config.json");
    const eofUrlIo = createCapturedIo(true);
    eofUrlIo.stdin.end();
    const eofUrlCode = await runCli(["init"], {
      io: eofUrlIo.io,
      env: { [ENV_VAR_CONFIG]: eofUrlPath },
    });
    expect(eofUrlCode).toBe(CLI_EXIT_ERROR);
    expect(eofUrlIo.getStderr()).toContain("cancelled");
    expect(await loadStoredConfig(eofUrlPath)).toBeNull();

    const eofSecretPath = path.join(dir, "eof-secret-config.json");
    const eofSecretIo = createCapturedIo(true);
    eofSecretIo.stdin.end(`${TEST_RELAY_URL}${NEWLINE_CHAR}`);
    const eofSecretCode = await runCli(["init"], {
      io: eofSecretIo.io,
      env: { [ENV_VAR_CONFIG]: eofSecretPath },
    });
    expect(eofSecretCode).toBe(CLI_EXIT_ERROR);
    expect(eofSecretIo.getStderr()).toContain("cancelled");
    expect(await loadStoredConfig(eofSecretPath)).toBeNull();

    const ctrlCSecretPath = path.join(dir, "ctrlc-secret-config.json");
    const ctrlCSecretIo = createCapturedIo(true);
    const ctrlCPromise = runCli(["init"], {
      io: ctrlCSecretIo.io,
      env: { [ENV_VAR_CONFIG]: ctrlCSecretPath },
    });
    ctrlCSecretIo.stdin.write(`${TEST_RELAY_URL}${NEWLINE_CHAR}`);
    await waitForCondition(() =>
      ctrlCSecretIo.getStdout().includes("DIRPEEK_SECRET"),
    );
    ctrlCSecretIo.stdin.write(HOTKEY_CTRL_C);
    const ctrlCCode = await ctrlCPromise;
    expect(ctrlCCode).toBe(CLI_EXIT_ERROR);
    expect(ctrlCSecretIo.getStderr()).toContain("cancelled");
    expect(await loadStoredConfig(ctrlCSecretPath)).toBeNull();
  });

  it("fails cleanly on missing config or invalid target directories for perma", async () => {
    const dir = await makeTempDir();
    const missingConfigPath = path.join(dir, "does-not-exist.json");

    const missingConfigIo = createCapturedIo();
    const missingConfigCode = await runCli([COMMAND_PERMA], {
      io: missingConfigIo.io,
      cwd: dir,
      env: { [ENV_VAR_CONFIG]: missingConfigPath },
    });
    expect(missingConfigCode).toBe(CLI_EXIT_ERROR);
    expect(missingConfigIo.getStderr()).toContain("dirpeek init");

    const badDirIo = createCapturedIo();
    const badDirCode = await runCli(
      [COMMAND_PERMA, path.join(dir, "missing-subdir")],
      {
        io: badDirIo.io,
        cwd: dir,
        env: {
          [ENV_VAR_CONFIG]: missingConfigPath,
          [ENV_VAR_RELAY_URL]: TEST_RELAY_URL,
          [RELAY_SECRET_ENV_VAR]: TEST_SECRET,
        },
      },
    );
    expect(badDirCode).toBe(CLI_EXIT_ERROR);
    expect(badDirIo.getStderr()).toContain("Target directory not found");
    expect(badDirIo.getStderr()).not.toContain(TEST_SECRET);

    const fileTarget = path.join(dir, "not-a-dir.txt");
    await fs.writeFile(fileTarget, "hello", UTF8_ENCODING);
    const fileTargetIo = createCapturedIo();
    const fileTargetCode = await runCli([COMMAND_PERMA, fileTarget], {
      io: fileTargetIo.io,
      cwd: dir,
      env: {
        [ENV_VAR_CONFIG]: missingConfigPath,
        [ENV_VAR_RELAY_URL]: TEST_RELAY_URL,
        [RELAY_SECRET_ENV_VAR]: TEST_SECRET,
      },
    });
    expect(fileTargetCode).toBe(CLI_EXIT_ERROR);
    expect(fileTargetIo.getStderr()).toContain("not a directory");
  });

  it("latches a directory, streams safe live audit logs, and handles repeated SIGINT cleanly", async () => {
    const ws = await createTempWorkspace(`dirpeek-cli-${SPECIAL_SECRET}-${ENCODED_SECRET}-`);
    tempWorkspaces.push(ws);
    await writeWorkspaceFile(ws.root, "hello.txt", `${READABLE_CONTENT}${NEWLINE_CHAR}`);
    await writeWorkspaceFile(ws.root, ".env", `${SECRET_ENV_CONTENT}${NEWLINE_CHAR}`);

    const wss = new WebSocketServer({
      host: LOCALHOST_HOST,
      port: EPHEMERAL_PORT,
    });
    activeWsServers.push(wss);
    await new Promise<void>((resolve, reject) => {
      wss.once("listening", () => resolve());
      wss.once("error", reject);
    });
    const address = wss.address() as AddressInfo;

    wss.on("headers", (headers) => {
      headers.push(`${HEADER_DIRPEEK_ASSIGNED_WORKSPACE}: workspace-2`);
    });
    let serverSocket: WebSocket | null = null;
    const receivedMessages: string[] = [];
    wss.on("connection", (socket) => {
      serverSocket = socket;
      socket.on("message", (data: RawData) => {
        receivedMessages.push(
          typeof data === "string" ? data : Buffer.from(data as Buffer).toString(UTF8_ENCODING),
        );
      });
    });

    const signalHolder: { trigger?: (signal: NodeJS.Signals) => void } = {};
    const capturedIo = createCapturedIo();
    const runPromise = runCli([COMMAND_PERMA, ws.root], {
      io: capturedIo.io,
      env: {
        [ENV_VAR_RELAY_URL]: `http://${LOCALHOST_HOST}:${address.port}/${ENCODED_SECRET}`,
        [RELAY_SECRET_ENV_VAR]: SPECIAL_SECRET,
      },
      registerSignalHandlers: (onSignal) => {
        signalHolder.trigger = onSignal;
        return () => {
          delete signalHolder.trigger;
        };
      },
    });

    await waitForCondition(() => serverSocket !== null);
    const activeSocket = serverSocket as unknown as WebSocket;

    const readRequest: RelayRequestEnvelope = {
      type: RELAY_ENVELOPE_MCP_REQUEST,
      requestId: "cli-req-1",
      payload: {
        jsonrpc: JSON_RPC_VERSION,
        id: RPC_ID_ONE,
        method: MCP_METHOD_TOOLS_CALL,
        params: {
          name: TOOL_READ_LINES,
          arguments: { items: [{ path: "hello.txt", startLine: LINE_ONE, endLine: LINE_ONE }] },
        },
      },
    };
    activeSocket.send(JSON.stringify(readRequest));

    const envRequest: RelayRequestEnvelope = {
      type: RELAY_ENVELOPE_MCP_REQUEST,
      requestId: "cli-req-2",
      payload: {
        jsonrpc: JSON_RPC_VERSION,
        id: RPC_ID_TWO,
        method: MCP_METHOD_TOOLS_CALL,
        params: {
          name: TOOL_READ_LINES,
          arguments: { items: [{ path: ".env", startLine: LINE_ONE, endLine: LINE_ONE }] },
        },
      },
    };
    activeSocket.send(JSON.stringify(envRequest));
    activeSocket.send(JSON.stringify({
      ...envRequest,
      requestId: "cli-req-secret-path",
      payload: {
        ...envRequest.payload,
        params: {
          name: TOOL_READ_LINES,
          arguments: { items: [{ path: `${SPECIAL_SECRET}-${ENCODED_SECRET}.txt` }] },
        },
      },
    }));

    await waitForCondition(
      () =>
        capturedIo.getStdout().includes("hello.txt:1-1") &&
        capturedIo.getStdout().includes(".env:1-1") &&
        capturedIo.getStdout().includes(`${MASKED_SECRET_DISPLAY}-${MASKED_SECRET_DISPLAY}.txt`),
    );

    signalHolder.trigger?.(SIGNAL_SIGINT);
    signalHolder.trigger?.(SIGNAL_SIGINT);
    const exitCode = await runPromise;

    expect(exitCode).toBe(CLI_EXIT_OK);
    const stdout = capturedIo.getStdout();
    const stderr = capturedIo.getStderr();
    expect(stdout).toContain("Requested workspace: workspace");
    expect(stdout).toContain("Tools:     tree, search, read_lines, git_diff, outline, workspaces");
    expect(stdout).toContain("CONNECTED");
    expect(stdout).toContain("Relay session active (workspace: workspace-2)");
    expect(stdout).toContain("hello.txt:1-1");
    expect(stdout).toContain(".env:1-1");
    expect(stdout).toContain("Unlatched cleanly.");
    expect(stdout).toContain("unlatching");
    for (const secret of [SPECIAL_SECRET, ENCODED_SECRET]) {
      expect(stdout).not.toContain(secret);
      expect(stderr).not.toContain(secret);
    }
    expect(stdout).not.toContain(READABLE_CONTENT);
    expect(stdout).not.toContain(SECRET_ENV_CONTENT);
    expect(receivedMessages.length).toBeGreaterThanOrEqual(ONE);
  });

  it("exits with masked, actionable guidance on an immediate workspace conflict", async () => {
    const ws = await createTempWorkspace("dirpeek-cli-conflict-");
    tempWorkspaces.push(ws);
    const wss = new WebSocketServer({ host: LOCALHOST_HOST, port: EPHEMERAL_PORT });
    activeWsServers.push(wss);
    await new Promise<void>((resolve, reject) => {
      wss.once("listening", resolve);
      wss.once("error", reject);
    });
    const address = wss.address() as AddressInfo;
    wss.on("connection", (socket) => {
      socket.close(WS_CLOSE_WORKSPACE_NAME_CONFLICT, `Alias taken ${SPECIAL_SECRET} ${ENCODED_SECRET}`);
    });
    const captured = createCapturedIo();
    const exit = await runCli([COMMAND_PERMA, ws.root, "--name=app"], {
      io: captured.io,
      env: {
        [ENV_VAR_RELAY_URL]: `http://${LOCALHOST_HOST}:${address.port}`,
        [RELAY_SECRET_ENV_VAR]: SPECIAL_SECRET,
      },
      registerSignalHandlers: () => () => undefined,
    });
    expect(exit).toBe(CLI_EXIT_ERROR);
    expect(captured.getStdout()).toContain("Requested workspace: app");
    expect(captured.getStdout()).not.toContain("CONNECTED");
    expect(captured.getStderr()).toContain(String(WS_CLOSE_WORKSPACE_NAME_CONFLICT));
    expect(captured.getStderr()).toContain("Alias taken");
    expect(captured.getStderr()).toContain("--name");
    expect(captured.getStderr()).not.toContain(SPECIAL_SECRET);
    expect(captured.getStderr()).not.toContain(ENCODED_SECRET);
  });

  it("exits 0 on hot-swap close code 4001 and exits 1 on HTTP 401 auth failure", async () => {
    const ws = await createTempWorkspace("dirpeek-cli-exit-");
    tempWorkspaces.push(ws);

    const wss = new WebSocketServer({
      host: LOCALHOST_HOST,
      port: EPHEMERAL_PORT,
    });
    activeWsServers.push(wss);
    await new Promise<void>((resolve, reject) => {
      wss.once("listening", () => resolve());
      wss.once("error", reject);
    });
    const wsAddress = wss.address() as AddressInfo;

    wss.on("connection", (socket) => {
      socket.close(WS_CLOSE_REPLACED_BY_NEW_SESSION, WS_CLOSE_REASON_REPLACED);
    });

    const replaceIo = createCapturedIo();
    const replaceCode = await runCli([COMMAND_PERMA, ws.root], {
      io: replaceIo.io,
      env: {
        [ENV_VAR_RELAY_URL]: `http://${LOCALHOST_HOST}:${wsAddress.port}`,
        [RELAY_SECRET_ENV_VAR]: TEST_SECRET,
      },
      registerSignalHandlers: () => () => undefined,
    });
    expect(replaceCode).toBe(CLI_EXIT_OK);
    expect(replaceIo.getStdout()).toContain("4001");
    expect(replaceIo.getStdout()).toContain("A newer session replaced this workspace");
    expect(replaceIo.getStdout()).not.toContain(TEST_SECRET);

    const authServer = http.createServer(
      (_req: IncomingMessage, res: ServerResponse) => {
        res.statusCode = HTTP_STATUS_UNAUTHORIZED;
        res.end();
      },
    );
    activeHttpServers.push(authServer);
    await new Promise<void>((resolve, reject) => {
      authServer.once("listening", () => resolve());
      authServer.once("error", reject);
      authServer.listen(EPHEMERAL_PORT, LOCALHOST_HOST);
    });
    const authAddress = authServer.address() as AddressInfo;

    const authIo = createCapturedIo();
    const authCode = await runCli([COMMAND_PERMA, ws.root], {
      io: authIo.io,
      env: {
        [ENV_VAR_RELAY_URL]: `http://${LOCALHOST_HOST}:${authAddress.port}`,
        [RELAY_SECRET_ENV_VAR]: TEST_SECRET,
      },
      registerSignalHandlers: () => () => undefined,
    });
    expect(authCode).toBe(CLI_EXIT_ERROR);
    expect(authIo.getStderr()).toContain("401");
    expect(authIo.getStderr()).not.toContain(TEST_SECRET);

    const notFoundServer = http.createServer(
      (_req: IncomingMessage, res: ServerResponse) => {
        res.statusCode = HTTP_STATUS_NOT_FOUND;
        res.end();
      },
    );
    activeHttpServers.push(notFoundServer);
    await new Promise<void>((resolve, reject) => {
      notFoundServer.once("listening", () => resolve());
      notFoundServer.once("error", reject);
      notFoundServer.listen(EPHEMERAL_PORT, LOCALHOST_HOST);
    });
    const notFoundAddress = notFoundServer.address() as AddressInfo;

    const notFoundIo = createCapturedIo();
    const notFoundCode = await runCli([COMMAND_PERMA, ws.root], {
      io: notFoundIo.io,
      env: {
        [ENV_VAR_RELAY_URL]: `http://${LOCALHOST_HOST}:${notFoundAddress.port}`,
        [RELAY_SECRET_ENV_VAR]: TEST_SECRET,
      },
      registerSignalHandlers: () => () => undefined,
    });
    expect(notFoundCode).toBe(CLI_EXIT_ERROR);
    expect(notFoundIo.getStderr()).toContain("404");
    expect(notFoundIo.getStderr()).toContain("dirpeek perma reset");
    expect(notFoundIo.getStderr()).toContain("dirpeek perma");
    expect(notFoundIo.getStderr()).not.toContain(TEST_SECRET);
  });
});
