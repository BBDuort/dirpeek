import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import {
  AUTH_BEARER_PREFIX,
  HEADER_DIRPEEK_ASSIGNED_WORKSPACE,
  HEADER_DIRPEEK_RECONNECT,
  HEADER_DIRPEEK_SESSION_ID,
  HEADER_DIRPEEK_WORKSPACE,
  HEADER_DIRPEEK_WORKSPACE_EXPLICIT,
  HEADER_DIRPEEK_WORKSPACE_KEY,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_SERVICE_UNAVAILABLE,
  HTTP_STATUS_UNAUTHORIZED,
  INTERNAL_ERROR,
  INVALID_REQUEST,
  JSON_RPC_VERSION,
  MCP_METHOD_INITIALIZE,
  MCP_METHOD_INITIALIZED_NOTIFICATION,
  MCP_METHOD_TOOLS_CALL,
  MCP_METHOD_TOOLS_LIST,
  MCP_PROTOCOL_VERSION,
  RELAY_ENVELOPE_ERROR,
  RELAY_ENVELOPE_MCP_REQUEST,
  RELAY_ENVELOPE_MCP_RESPONSE,
  RELAY_ENVELOPE_PING,
  RELAY_ENVELOPE_PONG,
  RELAY_ROUTE_WS,
  RELAY_WS_PING_MESSAGE,
  RELAY_WS_PONG_MESSAGE,
  RELAY_WS_RECONNECT_HEADER_VALUE,
  TOOL_READ_LINES,
  TOOL_TREE,
  WS_CLOSE_INTERNAL_ERROR,
  WS_CLOSE_NORMAL,
  WS_CLOSE_REASON_REPLACED,
  WS_CLOSE_REASON_SHUTDOWN,
  WS_CLOSE_REPLACED_BY_NEW_SESSION,
  type JsonRpcErrorResponse,
  type JsonRpcRequest,
  type JsonRpcSuccessResponse,
  type McpInitializeResult,
  type McpToolCallResult,
  type McpToolsListResult,
  type RelayErrorEnvelope,
  type RelayPingEnvelope,
  type RelayPongEnvelope,
  type RelayRequestEnvelope,
  type RelayResponseEnvelope,
} from "@dirpeek/shared";
import { ONE, UTF8_ENCODING, ZERO } from "../src/constants.js";
import { createMcpDispatcher, type McpDispatcher } from "../src/mcp/dispatcher.js";
import { computeReconnectDelayMs } from "../src/relay/backoff.js";
import { createRelayClient } from "../src/relay/client.js";
import type {
  RelayAuditEvent,
  RelayAuthFailedInfo,
  RelayClient,
  RelayClientState,
  RelayCloseInfo,
  RelayNotFoundInfo,
  RelayReconnectInfo,
} from "../src/relay/types.js";
import {
  buildRelayAuthHeaders,
  buildRelayHttpBaseUrl,
  buildRelayMcpEndpointShape,
  buildRelayWebSocketUrl,
} from "../src/relay/url.js";
import {
  createTempWorkspace,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const LOCALHOST_HOST = "127.0.0.1";
const EPHEMERAL_PORT = 0;
const TEST_SECRET = "dirpeek-test-secret-token-9f8e7d6c";
const TEST_FILE_SECRET_CONTENT = "SUPER_SECRET_API_KEY=do-not-leak-me";
const TEST_FILE_READABLE_CONTENT = "UNIQUE_FILE_BODY_LINE_ONE\nUNIQUE_FILE_BODY_LINE_TWO\n";
const RPC_ID_ONE = 1;
const RPC_ID_TWO = 2;
const RPC_ID_THREE = 3;
const RPC_ID_FOUR = 4;
const RPC_ID_FIVE = 5;
const EXPECTED_TOOL_COUNT = 6;
const FAST_HEARTBEAT_MS = 35;
const SLOW_HEARTBEAT_MS = 60000;
const FAST_RECONNECT_INITIAL_MS = 25;
const FAST_RECONNECT_MAX_MS = 100;
const ZERO_JITTER = 0;
const WAIT_TIMEOUT_MS = 3000;
const POLL_INTERVAL_MS = 10;
const NO_ACTIVITY_WAIT_MS = 140;
const RECONNECT_CANCEL_DELAY_MS = 80;
const SECOND_CONNECTION_COUNT = 2;
const SMALL_MAX_PAYLOAD_BYTES = 180;
const OVERSIZED_FILL_BYTES = 260;
const PING_TIMESTAMP_MS = 1735689600000;
const BACKOFF_INITIAL_MS = 100;
const BACKOFF_MAX_MS = 500;
const BACKOFF_MULTIPLIER = 2;
const BACKOFF_ATTEMPT_ZERO = 0;
const BACKOFF_ATTEMPT_ONE = 1;
const BACKOFF_ATTEMPT_TWO = 2;
const BACKOFF_ATTEMPT_FIVE = 5;
const BACKOFF_EXPECTED_ONE = 200;
const BACKOFF_EXPECTED_TWO = 400;
const BACKOFF_JITTER_RATIO = 0.25;
const BACKOFF_JITTER_LOW_MIN = 75;
const BACKOFF_JITTER_HIGH_MAX = 125;
const RANDOM_LOW = 0;
const RANDOM_HIGH = 1;
const LINE_ONE = 1;
const LINE_TWO = 2;
const FAST_PONG_TIMEOUT_MS = 30;
const FAST_HANDSHAKE_TIMEOUT_MS = 80;
const PASTED_MCP_SECRET = "pasted-secret-token-never-echo-998877";
const EMBEDDED_PASSWORD = "embedded-password-never-echo-554433";
const SESSION_ID_HEADER_LOWER = HEADER_DIRPEEK_SESSION_ID.toLowerCase();
const RECONNECT_HEADER_LOWER = HEADER_DIRPEEK_RECONNECT.toLowerCase();

interface CapturedConnection {
  readonly headers: IncomingMessage["headers"];
  readonly socket: WebSocket;
  readonly url: string;
  readonly authorization: string | undefined;
  readonly sessionId: string | undefined;
  readonly reconnect: string | undefined;
  readonly messages: string[];
  readonly closePromise: Promise<RelayCloseInfo>;
  waitForMessage(
    predicate: (message: string) => boolean,
    timeoutMs?: number,
  ): Promise<string>;
}

interface LocalRelayServer {
  readonly httpBaseUrl: string;
  readonly connections: CapturedConnection[];
  waitForConnection(index: number, timeoutMs?: number): Promise<CapturedConnection>;
  close(): Promise<void>;
}

const activeWorkspaces: TempWorkspace[] = [];
const activeClients: RelayClient[] = [];
const activeServers: LocalRelayServer[] = [];
const activeHttpServers: http.Server[] = [];
const activeTcpServers: net.Server[] = [];

function rawDataToString(data: RawData): string {
  if (typeof data === "string") {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString(UTF8_ENCODING);
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString(UTF8_ENCODING);
  }
  return Buffer.from(data).toString(UTF8_ENCODING);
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

async function startLocalRelayServer(assignment?: string, autoPong = true): Promise<LocalRelayServer> {
  const wss = new WebSocketServer({
    autoPong,
    host: LOCALHOST_HOST,
    port: EPHEMERAL_PORT,
  });

  await new Promise<void>((resolve, reject) => {
    wss.once("listening", () => resolve());
    wss.once("error", reject);
  });

  const address = wss.address() as AddressInfo;
  const httpBaseUrl = `http://${LOCALHOST_HOST}:${address.port}`;
  const connections: CapturedConnection[] = [];

  if (assignment !== undefined) {
    wss.on("headers", (headers) => {
      headers.push(`${HEADER_DIRPEEK_ASSIGNED_WORKSPACE}: ${assignment}`);
    });
  }

  wss.on("connection", (socket: WebSocket, request: IncomingMessage) => {
    const messages: string[] = [];
    const waiters: Array<{
      readonly predicate: (message: string) => boolean;
      readonly resolve: (message: string) => void;
    }> = [];

    const closePromise = new Promise<RelayCloseInfo>((resolve) => {
      socket.once("close", (code: number, reason: Buffer) => {
        resolve({ code, reason: reason.toString(UTF8_ENCODING) });
      });
    });

    socket.on("message", (data: RawData) => {
      const text = rawDataToString(data);
      messages.push(text);
      for (let index = waiters.length - ONE; index >= ZERO; index -= ONE) {
        const waiter = waiters[index];
        if (waiter !== undefined && waiter.predicate(text)) {
          waiters.splice(index, ONE);
          waiter.resolve(text);
        }
      }
    });

    const captured: CapturedConnection = {
      headers: request.headers,
      socket,
      url: request.url ?? "",
      authorization: request.headers.authorization,
      sessionId:
        typeof request.headers[SESSION_ID_HEADER_LOWER] === "string"
          ? request.headers[SESSION_ID_HEADER_LOWER]
          : undefined,
      reconnect:
        typeof request.headers[RECONNECT_HEADER_LOWER] === "string"
          ? request.headers[RECONNECT_HEADER_LOWER]
          : undefined,
      messages,
      closePromise,
      waitForMessage(
        predicate: (message: string) => boolean,
        timeoutMs: number = WAIT_TIMEOUT_MS,
      ): Promise<string> {
        const existing = messages.find(predicate);
        if (existing !== undefined) {
          return Promise.resolve(existing);
        }
        return new Promise<string>((resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new Error("Timed out waiting for WebSocket message"));
          }, timeoutMs);
          waiters.push({
            predicate,
            resolve(message: string) {
              clearTimeout(timer);
              resolve(message);
            },
          });
        });
      },
    };

    connections.push(captured);
  });

  const server: LocalRelayServer = {
    httpBaseUrl,
    connections,
    async waitForConnection(
      index: number,
      timeoutMs: number = WAIT_TIMEOUT_MS,
    ): Promise<CapturedConnection> {
      await waitForCondition(() => connections.length > index, timeoutMs);
      const connection = connections[index];
      if (connection === undefined) {
        throw new Error("Expected connection was missing");
      }
      return connection;
    },
    async close(): Promise<void> {
      for (const connection of connections) {
        if (connection.socket.readyState === connection.socket.OPEN) {
          connection.socket.terminate();
        }
      }
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    },
  };

  activeServers.push(server);
  return server;
}

async function createTestDispatcher(): Promise<McpDispatcher> {
  const ws = await createTempWorkspace("dirpeek-relay-client-");
  activeWorkspaces.push(ws);
  await writeWorkspaceFile(ws.root, "src/app.ts", TEST_FILE_READABLE_CONTENT);
  await writeWorkspaceFile(ws.root, ".env", `${TEST_FILE_SECRET_CONTENT}\n`);
  return createMcpDispatcher(ws.root);
}

function sendRelayRequest(
  connection: CapturedConnection,
  requestId: string,
  payload: JsonRpcRequest,
): void {
  const envelope: RelayRequestEnvelope = {
    type: RELAY_ENVELOPE_MCP_REQUEST,
    requestId,
    payload,
  };
  connection.socket.send(JSON.stringify(envelope));
}

async function waitForEnvelopeByRequestId(
  connection: CapturedConnection,
  requestId: string,
): Promise<RelayResponseEnvelope | RelayErrorEnvelope> {
  const raw = await connection.waitForMessage((message) => {
    try {
      const parsed = JSON.parse(message) as Record<string, unknown>;
      return parsed["requestId"] === requestId;
    } catch {
      return false;
    }
  });
  return JSON.parse(raw) as RelayResponseEnvelope | RelayErrorEnvelope;
}

afterEach(async () => {
  while (activeClients.length > ZERO) {
    const client = activeClients.pop();
    if (client !== undefined) {
      await client.stop();
    }
  }
  while (activeServers.length > ZERO) {
    const server = activeServers.pop();
    if (server !== undefined) {
      await server.close();
    }
  }
  while (activeHttpServers.length > ZERO) {
    const httpServer = activeHttpServers.pop();
    if (httpServer !== undefined) {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    }
  }
  while (activeTcpServers.length > ZERO) {
    const tcpServer = activeTcpServers.pop();
    if (tcpServer !== undefined) {
      await new Promise<void>((resolve) => {
        tcpServer.close(() => resolve());
      });
    }
  }
  while (activeWorkspaces.length > ZERO) {
    const ws = activeWorkspaces.pop();
    if (ws !== undefined) {
      await ws.cleanup();
    }
  }
});

describe("relay client helpers", () => {
  it("normalizes relay URLs to /ws without query strings and validates secrets", () => {
    expect(buildRelayWebSocketUrl("https://relay.example.com")).toBe(
      "wss://relay.example.com/ws",
    );
    expect(buildRelayWebSocketUrl("https://relay.example.com///")).toBe(
      "wss://relay.example.com/ws",
    );
    expect(buildRelayWebSocketUrl("http://127.0.0.1:8787/")).toBe(
      "ws://127.0.0.1:8787/ws",
    );
    expect(buildRelayWebSocketUrl("ws://127.0.0.1:8787/ws/")).toBe(
      "ws://127.0.0.1:8787/ws",
    );
    expect(buildRelayWebSocketUrl("https://relay.example.com/prefix/")).toBe(
      "wss://relay.example.com/prefix/ws",
    );

    expect(() =>
      buildRelayWebSocketUrl("https://relay.example.com/ws?token=leak"),
    ).toThrow();
    expect(() => buildRelayWebSocketUrl("ftp://relay.example.com")).toThrow();
    expect(() => buildRelayWebSocketUrl("not-a-url")).toThrow();

    let mcpPathErrorMessage = "";
    try {
      buildRelayWebSocketUrl(
        `https://dirpeek-relay.user.workers.dev/mcp/${PASTED_MCP_SECRET}`,
      );
    } catch (error) {
      mcpPathErrorMessage = error instanceof Error ? error.message : String(error);
    }
    expect(mcpPathErrorMessage).toContain("/mcp");
    expect(mcpPathErrorMessage).not.toContain(PASTED_MCP_SECRET);
    expect(() =>
      buildRelayWebSocketUrl("https://dirpeek-relay.user.workers.dev/mcp"),
    ).toThrow(/\/mcp/);

    let credErrorMessage = "";
    try {
      buildRelayWebSocketUrl(
        `https://alice:${EMBEDDED_PASSWORD}@dirpeek-relay.user.workers.dev`,
      );
    } catch (error) {
      credErrorMessage = error instanceof Error ? error.message : String(error);
    }
    expect(credErrorMessage).toContain("credentials");
    expect(credErrorMessage).not.toContain(EMBEDDED_PASSWORD);

    expect(buildRelayAuthHeaders(TEST_SECRET)).toEqual({
      Authorization: `${AUTH_BEARER_PREFIX}${TEST_SECRET}`,
    });
    expect(() => buildRelayAuthHeaders("   ")).toThrow();

    expect(buildRelayHttpBaseUrl("wss://relay.example.com/ws")).toBe(
      "https://relay.example.com",
    );
    expect(buildRelayHttpBaseUrl("http://127.0.0.1:8787///")).toBe(
      "http://127.0.0.1:8787",
    );
    expect(buildRelayMcpEndpointShape("https://relay.example.com/")).toBe(
      "https://relay.example.com/mcp/<DIRPEEK_SECRET>",
    );
  });

  it("computes bounded exponential backoff with jitter", () => {
    const config = {
      initialDelayMs: BACKOFF_INITIAL_MS,
      maxDelayMs: BACKOFF_MAX_MS,
      multiplier: BACKOFF_MULTIPLIER,
      jitterRatio: ZERO_JITTER,
    };
    expect(computeReconnectDelayMs(BACKOFF_ATTEMPT_ZERO, config)).toBe(
      BACKOFF_INITIAL_MS,
    );
    expect(computeReconnectDelayMs(BACKOFF_ATTEMPT_ONE, config)).toBe(
      BACKOFF_EXPECTED_ONE,
    );
    expect(computeReconnectDelayMs(BACKOFF_ATTEMPT_TWO, config)).toBe(
      BACKOFF_EXPECTED_TWO,
    );
    expect(computeReconnectDelayMs(BACKOFF_ATTEMPT_FIVE, config)).toBe(
      BACKOFF_MAX_MS,
    );

    const lowJitter = computeReconnectDelayMs(BACKOFF_ATTEMPT_ZERO, {
      ...config,
      jitterRatio: BACKOFF_JITTER_RATIO,
      random: () => RANDOM_LOW,
    });
    const highJitter = computeReconnectDelayMs(BACKOFF_ATTEMPT_ZERO, {
      ...config,
      jitterRatio: BACKOFF_JITTER_RATIO,
      random: () => RANDOM_HIGH,
    });
    expect(lowJitter).toBe(BACKOFF_JITTER_LOW_MIN);
    expect(highJitter).toBe(BACKOFF_JITTER_HIGH_MAX);
  });
});

describe("outbound WebSocket relay client", () => {
  it("authenticates via Bearer header on /ws, bridges MCP requests/notifications, and emits safe audit metadata", async () => {
    const server = await startLocalRelayServer();
    const dispatcher = await createTestDispatcher();
    const auditEvents: RelayAuditEvent[] = [];

    const client = createRelayClient({
      relayUrl: `${server.httpBaseUrl}/`,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: SLOW_HEARTBEAT_MS,
      onAuditEvent: (event) => auditEvents.push(event),
    });
    activeClients.push(client);
    client.start();

    const conn = await server.waitForConnection(ZERO);
    expect(conn.url).toBe(RELAY_ROUTE_WS);
    expect(conn.url.includes("?")).toBe(false);
    expect(conn.authorization).toBe(`${AUTH_BEARER_PREFIX}${TEST_SECRET}`);

    sendRelayRequest(conn, "req-init", {
      jsonrpc: JSON_RPC_VERSION,
      id: RPC_ID_ONE,
      method: MCP_METHOD_INITIALIZE,
    });
    const initEnvelope = (await waitForEnvelopeByRequestId(
      conn,
      "req-init",
    )) as RelayResponseEnvelope;
    expect(initEnvelope.type).toBe(RELAY_ENVELOPE_MCP_RESPONSE);
    const initResponse = initEnvelope.payload as JsonRpcSuccessResponse;
    expect(initResponse.id).toBe(RPC_ID_ONE);
    expect((initResponse.result as McpInitializeResult).protocolVersion).toBe(
      MCP_PROTOCOL_VERSION,
    );

    const messageCountBeforeNotification = conn.messages.length;
    sendRelayRequest(conn, "req-notify", {
      jsonrpc: JSON_RPC_VERSION,
      method: MCP_METHOD_INITIALIZED_NOTIFICATION,
    });
    await waitForCondition(() =>
      auditEvents.some((event) => event.requestId === "req-notify"),
    );
    await delay(NO_ACTIVITY_WAIT_MS);
    expect(conn.messages.length).toBe(messageCountBeforeNotification);

    sendRelayRequest(conn, "req-list", {
      jsonrpc: JSON_RPC_VERSION,
      id: RPC_ID_TWO,
      method: MCP_METHOD_TOOLS_LIST,
    });
    const listEnvelope = (await waitForEnvelopeByRequestId(
      conn,
      "req-list",
    )) as RelayResponseEnvelope;
    const listResponse = listEnvelope.payload as JsonRpcSuccessResponse;
    expect(
      (listResponse.result as McpToolsListResult).tools.length,
    ).toBe(EXPECTED_TOOL_COUNT);

    sendRelayRequest(conn, "req-tree", {
      jsonrpc: JSON_RPC_VERSION,
      id: RPC_ID_THREE,
      method: MCP_METHOD_TOOLS_CALL,
      params: { name: TOOL_TREE, arguments: {} },
    });
    const treeEnvelope = (await waitForEnvelopeByRequestId(
      conn,
      "req-tree",
    )) as RelayResponseEnvelope;
    const treeCallResult = (treeEnvelope.payload as JsonRpcSuccessResponse)
      .result as McpToolCallResult;
    expect(treeCallResult.content[ZERO]?.text).toBe(".\n  src/\n    app.ts");

    sendRelayRequest(conn, "req-read", {
      jsonrpc: JSON_RPC_VERSION,
      id: RPC_ID_FOUR,
      method: MCP_METHOD_TOOLS_CALL,
      params: {
        name: TOOL_READ_LINES,
        arguments: {
          items: [{ path: "src/app.ts", startLine: LINE_ONE, endLine: LINE_TWO }],
        },
      },
    });
    const readEnvelope = (await waitForEnvelopeByRequestId(
      conn,
      "req-read",
    )) as RelayResponseEnvelope;
    const readCallResult = (readEnvelope.payload as JsonRpcSuccessResponse)
      .result as McpToolCallResult;
    expect(readCallResult.content[ZERO]?.text).toBe(
      "=== src/app.ts [L1-2/2] ===\nL1: UNIQUE_FILE_BODY_LINE_ONE\nL2: UNIQUE_FILE_BODY_LINE_TWO",
    );

    sendRelayRequest(conn, "req-secret", {
      jsonrpc: JSON_RPC_VERSION,
      id: RPC_ID_FIVE,
      method: MCP_METHOD_TOOLS_CALL,
      params: {
        name: TOOL_READ_LINES,
        arguments: {
          items: [{ path: ".env", startLine: LINE_ONE, endLine: LINE_ONE }],
        },
      },
    });
    const secretEnvelope = (await waitForEnvelopeByRequestId(
      conn,
      "req-secret",
    )) as RelayResponseEnvelope;
    const secretCallResult = (secretEnvelope.payload as JsonRpcSuccessResponse)
      .result as McpToolCallResult;
    expect(secretCallResult.isError).toBe(true);

    const readAudit = auditEvents.find((event) => event.requestId === "req-read");
    expect(readAudit).toMatchObject({
      method: MCP_METHOD_TOOLS_CALL,
      toolName: TOOL_READ_LINES,
      summary: "src/app.ts:1-2",
      status: "ok",
      isNotification: false,
    });
    expect((readAudit?.responseBytes ?? ZERO) > ZERO).toBe(true);

    const secretAudit = auditEvents.find(
      (event) => event.requestId === "req-secret",
    );
    expect(secretAudit).toMatchObject({
      method: MCP_METHOD_TOOLS_CALL,
      toolName: TOOL_READ_LINES,
      summary: ".env:1-1",
      status: "error",
      isNotification: false,
    });

    const notifyAudit = auditEvents.find(
      (event) => event.requestId === "req-notify",
    );
    expect(notifyAudit).toMatchObject({
      method: MCP_METHOD_INITIALIZED_NOTIFICATION,
      responseBytes: ZERO,
      status: "ok",
      isNotification: true,
    });

    const serializedAudit = JSON.stringify(auditEvents);
    expect(serializedAudit).not.toContain(TEST_SECRET);
    expect(serializedAudit).not.toContain(TEST_FILE_SECRET_CONTENT);
    expect(serializedAudit).not.toContain("UNIQUE_FILE_BODY_LINE_ONE");
  });

  it("sends scheduled hibernation ping messages and handles text and JSON ping/pong frames", async () => {
    const server = await startLocalRelayServer();
    const dispatcher = await createTestDispatcher();
    const errors: Error[] = [];

    const client = createRelayClient({
      relayUrl: server.httpBaseUrl,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: FAST_HEARTBEAT_MS,
      onError: (error) => errors.push(error),
    });
    activeClients.push(client);
    client.start();

    const conn = await server.waitForConnection(ZERO);
    const firstPing = await conn.waitForMessage(
      (message) => message === RELAY_WS_PING_MESSAGE,
    );
    expect(firstPing).toBe(RELAY_WS_PING_MESSAGE);

    conn.socket.send(RELAY_WS_PONG_MESSAGE);

    const jsonPing: RelayPingEnvelope = {
      type: RELAY_ENVELOPE_PING,
      timestamp: PING_TIMESTAMP_MS,
    };
    conn.socket.send(JSON.stringify(jsonPing));

    const rawJsonPong = await conn.waitForMessage((message) => {
      try {
        const parsed = JSON.parse(message) as Record<string, unknown>;
        return parsed["type"] === RELAY_ENVELOPE_PONG;
      } catch {
        return false;
      }
    });
    const parsedJsonPong = JSON.parse(rawJsonPong) as RelayPongEnvelope;
    expect(parsedJsonPong).toEqual({
      type: RELAY_ENVELOPE_PONG,
      timestamp: PING_TIMESTAMP_MS,
    });

    const jsonPong: RelayPongEnvelope = {
      type: RELAY_ENVELOPE_PONG,
      timestamp: PING_TIMESTAMP_MS,
    };
    conn.socket.send(JSON.stringify(jsonPong));

    await delay(NO_ACTIVITY_WAIT_MS);
    expect(errors).toEqual([]);
  });

  it("stops without reconnecting when replaced with close code 4001", async () => {
    const server = await startLocalRelayServer();
    const dispatcher = await createTestDispatcher();
    const replacedInfos: RelayCloseInfo[] = [];
    const reconnectInfos: RelayReconnectInfo[] = [];
    const states: RelayClientState[] = [];

    const client = createRelayClient({
      relayUrl: server.httpBaseUrl,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: SLOW_HEARTBEAT_MS,
      backoff: {
        initialDelayMs: FAST_RECONNECT_INITIAL_MS,
        maxDelayMs: FAST_RECONNECT_MAX_MS,
        jitterRatio: ZERO_JITTER,
      },
      onStateChange: (state) => states.push(state),
      onReplaced: (info) => replacedInfos.push(info),
      onReconnectScheduled: (info) => reconnectInfos.push(info),
    });
    activeClients.push(client);
    client.start();

    const conn = await server.waitForConnection(ZERO);
    await waitForCondition(() => client.getState() === "connected");

    conn.socket.close(WS_CLOSE_REPLACED_BY_NEW_SESSION, WS_CLOSE_REASON_REPLACED);

    await waitForCondition(() => client.getState() === "replaced");
    await delay(NO_ACTIVITY_WAIT_MS);

    expect(server.connections.length).toBe(ONE);
    expect(reconnectInfos.length).toBe(ZERO);
    expect(replacedInfos).toEqual([
      {
        code: WS_CLOSE_REPLACED_BY_NEW_SESSION,
        reason: WS_CLOSE_REASON_REPLACED,
      },
    ]);
    expect(states[states.length - ONE]).toBe("replaced");
  });

  it("auto-reconnects after a transient close and resumes handling MCP requests", async () => {
    const server = await startLocalRelayServer();
    const dispatcher = await createTestDispatcher();
    const reconnectInfos: RelayReconnectInfo[] = [];

    const client = createRelayClient({
      relayUrl: server.httpBaseUrl,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: SLOW_HEARTBEAT_MS,
      backoff: {
        initialDelayMs: FAST_RECONNECT_INITIAL_MS,
        maxDelayMs: FAST_RECONNECT_MAX_MS,
        jitterRatio: ZERO_JITTER,
      },
      onReconnectScheduled: (info) => reconnectInfos.push(info),
    });
    activeClients.push(client);
    client.start();

    const firstConn = await server.waitForConnection(ZERO);
    await waitForCondition(() => client.getState() === "connected");

    firstConn.socket.close(WS_CLOSE_INTERNAL_ERROR, "Transient network drop");

    const secondConn = await server.waitForConnection(ONE);
    await waitForCondition(() => client.getState() === "connected");

    expect(server.connections.length).toBe(SECOND_CONNECTION_COUNT);
    expect(reconnectInfos.length).toBeGreaterThanOrEqual(ONE);

    sendRelayRequest(secondConn, "req-after-reconnect", {
      jsonrpc: JSON_RPC_VERSION,
      id: RPC_ID_ONE,
      method: MCP_METHOD_INITIALIZE,
    });
    const responseEnvelope = (await waitForEnvelopeByRequestId(
      secondConn,
      "req-after-reconnect",
    )) as RelayResponseEnvelope;
    expect(responseEnvelope.type).toBe(RELAY_ENVELOPE_MCP_RESPONSE);
    expect(
      ((responseEnvelope.payload as JsonRpcSuccessResponse).result as McpInitializeResult)
        .protocolVersion,
    ).toBe(MCP_PROTOCOL_VERSION);
  });

  it("closes cleanly on stop and cancels pending heartbeats and reconnect timers", async () => {
    const server = await startLocalRelayServer();
    const dispatcher = await createTestDispatcher();

    const client = createRelayClient({
      relayUrl: server.httpBaseUrl,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: FAST_HEARTBEAT_MS,
      backoff: {
        initialDelayMs: FAST_RECONNECT_INITIAL_MS,
        maxDelayMs: FAST_RECONNECT_MAX_MS,
        jitterRatio: ZERO_JITTER,
      },
    });
    activeClients.push(client);
    client.start();

    const conn = await server.waitForConnection(ZERO);
    await waitForCondition(() => client.getState() === "connected");

    await client.stop();
    expect(client.getState()).toBe("stopped");

    const closeInfo = await conn.closePromise;
    expect(closeInfo).toEqual({
      code: WS_CLOSE_NORMAL,
      reason: WS_CLOSE_REASON_SHUTDOWN,
    });

    await delay(NO_ACTIVITY_WAIT_MS);
    expect(server.connections.length).toBe(ONE);

    const reconnectClient = createRelayClient({
      relayUrl: server.httpBaseUrl,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: SLOW_HEARTBEAT_MS,
      backoff: {
        initialDelayMs: RECONNECT_CANCEL_DELAY_MS,
        maxDelayMs: RECONNECT_CANCEL_DELAY_MS,
        jitterRatio: ZERO_JITTER,
      },
    });
    activeClients.push(reconnectClient);
    reconnectClient.start();

    const secondConn = await server.waitForConnection(ONE);
    await waitForCondition(() => reconnectClient.getState() === "connected");
    secondConn.socket.close(WS_CLOSE_INTERNAL_ERROR, "Drop before stop");
    await waitForCondition(() => reconnectClient.getState() === "reconnecting");

    await reconnectClient.stop();
    expect(reconnectClient.getState()).toBe("stopped");
    await delay(NO_ACTIVITY_WAIT_MS);
    expect(server.connections.length).toBe(SECOND_CONNECTION_COUNT);
  });

  it("returns RelayErrorEnvelope on unexpected dispatcher failures and enforces payload byte caps", async () => {
    const server = await startLocalRelayServer();
    const throwingDispatcher: McpDispatcher = {
      canonicalRoot: "/virtual",
      workspaceName: "virtual",
      async dispatch(rawRequest: unknown) {
        const request = rawRequest as JsonRpcRequest;
        if (request.method === "explode") {
          throw new Error("Simulated dispatcher crash");
        }
        return {
          jsonrpc: JSON_RPC_VERSION,
          id: request.id ?? null,
          result: {
            oversized: "x".repeat(OVERSIZED_FILL_BYTES),
          },
        } as JsonRpcSuccessResponse | JsonRpcErrorResponse;
      },
    };

    const client = createRelayClient({
      relayUrl: server.httpBaseUrl,
      secret: TEST_SECRET,
      dispatcher: throwingDispatcher,
      heartbeatIntervalMs: SLOW_HEARTBEAT_MS,
      maxPayloadBytes: SMALL_MAX_PAYLOAD_BYTES,
    });
    activeClients.push(client);
    client.start();

    const conn = await server.waitForConnection(ZERO);
    await waitForCondition(() => client.getState() === "connected");

    sendRelayRequest(conn, "req-explode", {
      jsonrpc: JSON_RPC_VERSION,
      id: RPC_ID_ONE,
      method: "explode",
    });
    const explodeError = (await waitForEnvelopeByRequestId(
      conn,
      "req-explode",
    )) as RelayErrorEnvelope;
    expect(explodeError.type).toBe(RELAY_ENVELOPE_ERROR);
    expect(explodeError.requestId).toBe("req-explode");
    expect(explodeError.code).toBe(INTERNAL_ERROR);

    sendRelayRequest(conn, "req-too-big", {
      jsonrpc: JSON_RPC_VERSION,
      id: RPC_ID_TWO,
      method: "big",
    });
    const outboundCapError = (await waitForEnvelopeByRequestId(
      conn,
      "req-too-big",
    )) as RelayErrorEnvelope;
    expect(outboundCapError.type).toBe(RELAY_ENVELOPE_ERROR);
    expect(outboundCapError.requestId).toBe("req-too-big");
    expect(outboundCapError.code).toBe(INTERNAL_ERROR);

    conn.socket.send("a".repeat(OVERSIZED_FILL_BYTES));
    const inboundCapRaw = await conn.waitForMessage((message) => {
      try {
        const parsed = JSON.parse(message) as Record<string, unknown>;
        return (
          parsed["type"] === RELAY_ENVELOPE_ERROR &&
          parsed["code"] === INVALID_REQUEST
        );
      } catch {
        return false;
      }
    });
    const inboundCapError = JSON.parse(inboundCapRaw) as RelayErrorEnvelope;
    expect(inboundCapError.code).toBe(INVALID_REQUEST);
  });

  it("fails fast without reconnecting when the relay rejects /ws with HTTP 401", async () => {
    let requestCount = ZERO;
    const httpServer = http.createServer(
      (_request: IncomingMessage, response: ServerResponse) => {
        requestCount += ONE;
        response.statusCode = HTTP_STATUS_UNAUTHORIZED;
        response.end();
      },
    );
    activeHttpServers.push(httpServer);

    await new Promise<void>((resolve, reject) => {
      httpServer.once("listening", () => resolve());
      httpServer.once("error", reject);
      httpServer.listen(EPHEMERAL_PORT, LOCALHOST_HOST);
    });

    const address = httpServer.address() as AddressInfo;
    const dispatcher = await createTestDispatcher();
    const authFailures: RelayAuthFailedInfo[] = [];
    const reconnectInfos: RelayReconnectInfo[] = [];
    const states: RelayClientState[] = [];
    const errors: Error[] = [];

    const client = createRelayClient({
      relayUrl: `http://${LOCALHOST_HOST}:${address.port}`,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: SLOW_HEARTBEAT_MS,
      backoff: {
        initialDelayMs: FAST_RECONNECT_INITIAL_MS,
        maxDelayMs: FAST_RECONNECT_MAX_MS,
        jitterRatio: ZERO_JITTER,
      },
      onStateChange: (state) => states.push(state),
      onAuthFailed: (info) => authFailures.push(info),
      onReconnectScheduled: (info) => reconnectInfos.push(info),
      onError: (error) => errors.push(error),
    });
    activeClients.push(client);
    client.start();

    await waitForCondition(() => client.getState() === "auth_failed");
    await delay(NO_ACTIVITY_WAIT_MS);

    expect(requestCount).toBe(ONE);
    expect(reconnectInfos.length).toBe(ZERO);
    expect(errors.length).toBe(ZERO);
    expect(authFailures.length).toBe(ONE);
    expect(authFailures[ZERO]?.statusCode).toBe(HTTP_STATUS_UNAUTHORIZED);
    expect(authFailures[ZERO]?.message).not.toContain(TEST_SECRET);
    expect(states[states.length - ONE]).toBe("auth_failed");
  });

  it("fails fast without reconnecting when the relay returns HTTP 404 on /ws", async () => {
    let requestCount = ZERO;
    const httpServer = http.createServer(
      (_request: IncomingMessage, response: ServerResponse) => {
        requestCount += ONE;
        response.statusCode = HTTP_STATUS_NOT_FOUND;
        response.end();
      },
    );
    activeHttpServers.push(httpServer);

    await new Promise<void>((resolve, reject) => {
      httpServer.once("listening", () => resolve());
      httpServer.once("error", reject);
      httpServer.listen(EPHEMERAL_PORT, LOCALHOST_HOST);
    });

    const address = httpServer.address() as AddressInfo;
    const dispatcher = await createTestDispatcher();
    const notFoundEvents: RelayNotFoundInfo[] = [];
    const authFailures: RelayAuthFailedInfo[] = [];
    const reconnectInfos: RelayReconnectInfo[] = [];
    const states: RelayClientState[] = [];
    const errors: Error[] = [];

    const client = createRelayClient({
      relayUrl: `http://${LOCALHOST_HOST}:${address.port}`,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: SLOW_HEARTBEAT_MS,
      backoff: {
        initialDelayMs: FAST_RECONNECT_INITIAL_MS,
        maxDelayMs: FAST_RECONNECT_MAX_MS,
        jitterRatio: ZERO_JITTER,
      },
      onStateChange: (state) => states.push(state),
      onAuthFailed: (info) => authFailures.push(info),
      onRelayNotFound: (info) => notFoundEvents.push(info),
      onReconnectScheduled: (info) => reconnectInfos.push(info),
      onError: (error) => errors.push(error),
    });
    activeClients.push(client);
    client.start();

    await waitForCondition(() => client.getState() === "relay_not_found");
    await delay(NO_ACTIVITY_WAIT_MS);

    expect(requestCount).toBe(ONE);
    expect(reconnectInfos.length).toBe(ZERO);
    expect(authFailures.length).toBe(ZERO);
    expect(errors.length).toBe(ZERO);
    expect(notFoundEvents.length).toBe(ONE);
    expect(notFoundEvents[ZERO]?.statusCode).toBe(HTTP_STATUS_NOT_FOUND);
    expect(notFoundEvents[ZERO]?.message).not.toContain(TEST_SECRET);
    expect(states[states.length - ONE]).toBe("relay_not_found");
  });

  it("retries with backoff when the relay returns a transient non-401 HTTP status", async () => {
    let upgradeAttempt = ZERO;
    const wss = new WebSocketServer({ noServer: true });
    const httpServer = http.createServer();
    activeHttpServers.push(httpServer);

    httpServer.on("upgrade", (request, socket, head) => {
      upgradeAttempt += ONE;
      if (upgradeAttempt === ONE) {
        socket.write(
          `HTTP/1.1 ${HTTP_STATUS_SERVICE_UNAVAILABLE} Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
        );
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    });

    await new Promise<void>((resolve, reject) => {
      httpServer.once("listening", () => resolve());
      httpServer.once("error", reject);
      httpServer.listen(EPHEMERAL_PORT, LOCALHOST_HOST);
    });

    const address = httpServer.address() as AddressInfo;
    const dispatcher = await createTestDispatcher();
    const authFailures: RelayAuthFailedInfo[] = [];
    const reconnectInfos: RelayReconnectInfo[] = [];

    const client = createRelayClient({
      relayUrl: `http://${LOCALHOST_HOST}:${address.port}`,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: SLOW_HEARTBEAT_MS,
      backoff: {
        initialDelayMs: FAST_RECONNECT_INITIAL_MS,
        maxDelayMs: FAST_RECONNECT_MAX_MS,
        jitterRatio: ZERO_JITTER,
      },
      onAuthFailed: (info) => authFailures.push(info),
      onReconnectScheduled: (info) => reconnectInfos.push(info),
    });
    activeClients.push(client);
    client.start();

    await waitForCondition(() => client.getState() === "connected");
    expect(upgradeAttempt).toBe(SECOND_CONNECTION_COUNT);
    expect(authFailures.length).toBe(ZERO);
    expect(reconnectInfos.length).toBe(ONE);

    await client.stop();
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
  });

  it.each(["App-2", "invalid name"])("reuses the session and only valid assignments on reconnect (%s)", async (assignment) => {
    const server = await startLocalRelayServer(assignment);
    const dispatcher = await createTestDispatcher();
    const expected = assignment === "App-2" ? assignment : dispatcher.workspaceName;
    const connected: string[] = [];

    const client = createRelayClient({
      onConnected: (name) => connected.push(name),
      relayUrl: server.httpBaseUrl,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: SLOW_HEARTBEAT_MS,
      backoff: {
        initialDelayMs: FAST_RECONNECT_INITIAL_MS,
        maxDelayMs: FAST_RECONNECT_MAX_MS,
        jitterRatio: ZERO_JITTER,
      },
    });
    activeClients.push(client);
    client.start();

    const firstConn = await server.waitForConnection(ZERO);
    await waitForCondition(() => client.getState() === "connected");
    expect(firstConn.sessionId).toBeTruthy();
    expect(firstConn.reconnect).toBeUndefined();
    expect(firstConn.headers[HEADER_DIRPEEK_WORKSPACE.toLowerCase()]).toBe(dispatcher.workspaceName);
    expect(firstConn.headers[HEADER_DIRPEEK_WORKSPACE_EXPLICIT.toLowerCase()]).toBeUndefined();
    expect(connected).toEqual([expected]);

    firstConn.socket.close(WS_CLOSE_INTERNAL_ERROR, "Sleep drop");

    const secondConn = await server.waitForConnection(ONE);
    await waitForCondition(() => client.getState() === "connected");
    expect(secondConn.sessionId).toBe(firstConn.sessionId);
    expect(secondConn.reconnect).toBe(RELAY_WS_RECONNECT_HEADER_VALUE);
    expect(secondConn.headers[HEADER_DIRPEEK_WORKSPACE.toLowerCase()]).toBe(expected);
    expect(secondConn.headers[HEADER_DIRPEEK_WORKSPACE_KEY.toLowerCase()]).toBe(
      firstConn.headers[HEADER_DIRPEEK_WORKSPACE_KEY.toLowerCase()],
    );
    expect(secondConn.headers[HEADER_DIRPEEK_WORKSPACE_EXPLICIT.toLowerCase()]).toBeUndefined();
    expect(connected).toEqual([expected, expected]);
  });

  it("retries a headerless upgrade if only application pongs arrive", async () => {
    const server = await startLocalRelayServer(undefined, false);
    const connected: string[] = [];
    const client = createRelayClient({
      relayUrl: server.httpBaseUrl,
      secret: TEST_SECRET,
      dispatcher: await createTestDispatcher(),
      heartbeatIntervalMs: SLOW_HEARTBEAT_MS,
      confirmationTimeoutMs: FAST_HANDSHAKE_TIMEOUT_MS,
      backoff: { initialDelayMs: FAST_RECONNECT_INITIAL_MS, jitterRatio: ZERO_JITTER },
      onConnected: (name) => connected.push(name),
    });
    activeClients.push(client);
    client.start();
    const first = await server.waitForConnection(ZERO);
    first.socket.send(RELAY_WS_PONG_MESSAGE);
    const retry = await server.waitForConnection(ONE);
    expect(connected).toEqual([]);
    expect(retry.sessionId).toBe(first.sessionId);
    expect(retry.reconnect).toBeUndefined();
    retry.socket.pong();
    await waitForCondition(() => client.getState() === "connected");
    await delay(NO_ACTIVITY_WAIT_MS);
    expect(connected).toHaveLength(ONE);
    expect(client.getState()).toBe("connected");
  });

  it("terminates stale sockets on missed heartbeat pong deadline and reconnects automatically", async () => {
    const server = await startLocalRelayServer();
    const dispatcher = await createTestDispatcher();
    const reconnectInfos: RelayReconnectInfo[] = [];

    const client = createRelayClient({
      relayUrl: server.httpBaseUrl,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: FAST_HEARTBEAT_MS,
      pongTimeoutMs: FAST_PONG_TIMEOUT_MS,
      backoff: {
        initialDelayMs: FAST_RECONNECT_INITIAL_MS,
        maxDelayMs: FAST_RECONNECT_MAX_MS,
        jitterRatio: ZERO_JITTER,
      },
      onReconnectScheduled: (info) => reconnectInfos.push(info),
    });
    activeClients.push(client);
    client.start();

    const firstConn = await server.waitForConnection(ZERO);
    await firstConn.waitForMessage((msg) => msg === RELAY_WS_PING_MESSAGE);

    const secondConn = await server.waitForConnection(ONE);
    await waitForCondition(() => client.getState() === "connected");
    expect(secondConn.sessionId).toBe(firstConn.sessionId);
    expect(secondConn.reconnect).toBe(RELAY_WS_RECONNECT_HEADER_VALUE);
    expect(reconnectInfos.length).toBeGreaterThanOrEqual(ONE);
  });

  it("aborts hanging TCP handshakes using handshakeTimeoutMs and retries with backoff", async () => {
    const sockets: net.Socket[] = [];
    const tcpServer = net.createServer((socket) => {
      sockets.push(socket);
    });
    activeTcpServers.push(tcpServer);
    await new Promise<void>((resolve, reject) => {
      tcpServer.once("listening", () => resolve());
      tcpServer.once("error", reject);
      tcpServer.listen(EPHEMERAL_PORT, LOCALHOST_HOST);
    });
    const address = tcpServer.address() as AddressInfo;
    const dispatcher = await createTestDispatcher();
    const reconnectInfos: RelayReconnectInfo[] = [];

    const client = createRelayClient({
      relayUrl: `http://${LOCALHOST_HOST}:${address.port}`,
      secret: TEST_SECRET,
      dispatcher,
      heartbeatIntervalMs: SLOW_HEARTBEAT_MS,
      handshakeTimeoutMs: FAST_HANDSHAKE_TIMEOUT_MS,
      backoff: {
        initialDelayMs: FAST_RECONNECT_INITIAL_MS,
        maxDelayMs: FAST_RECONNECT_MAX_MS,
        jitterRatio: ZERO_JITTER,
      },
      onReconnectScheduled: (info) => reconnectInfos.push(info),
    });
    activeClients.push(client);
    client.start();

    await waitForCondition(() => reconnectInfos.length >= ONE);
    expect(reconnectInfos[ZERO]?.attempt).toBe(ONE);

    await client.stop();
    for (const socket of sockets) {
      socket.destroy();
    }
  });
});
