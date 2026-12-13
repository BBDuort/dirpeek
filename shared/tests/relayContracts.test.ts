import { describe, expect, it } from "vitest";
import {
  CACHE_CONTROL_NO_STORE,
  CORS_ALLOW_HEADERS_MCP,
  GIT_DIFF_TIMEOUT_MS,
  HEADER_CACHE_CONTROL,
  HEADER_DIRPEEK_RECONNECT,
  HEADER_DIRPEEK_SESSION_ID,
  HEADER_X_ROBOTS_TAG,
  HTTP_STATUS_GATEWAY_TIMEOUT,
  HTTP_STATUS_NO_CONTENT,
  HTTP_STATUS_PAYLOAD_TOO_LARGE,
  HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
  HTTP_STATUS_UPGRADE_REQUIRED,
  INVALID_REQUEST,
  isJsonContentTypeHeader,
  JSON_RPC_VERSION,
  MAX_GITIGNORE_FILE_BYTES,
  MAX_RELAY_PAYLOAD_BYTES,
  MAX_RESPONSE_BYTE_BUDGET,
  MAX_SEARCH_PATTERN_LENGTH,
  MCP_METHOD_PING,
  PARSE_ERROR,
  parseJsonRpcRequestBytes,
  RELAY_ENVELOPE_ERROR,
  RELAY_ENVELOPE_MCP_REQUEST,
  RELAY_ENVELOPE_MCP_RESPONSE,
  RELAY_ENVELOPE_PING,
  RELAY_ENVELOPE_PONG,
  RELAY_MCP_PATH_PREFIX,
  RELAY_REQUEST_TIMEOUT_MS,
  RELAY_ROUTE_HEALTH,
  RELAY_ROUTE_MCP,
  RELAY_ROUTE_WS,
  RELAY_SECURITY_HEADERS,
  RELAY_TIMEOUT,
  RELAY_WS_HANDSHAKE_TIMEOUT_MS,
  RELAY_WS_HEARTBEAT_INTERVAL_MS,
  RELAY_WS_PONG_TIMEOUT_MS,
  RELAY_WS_RECONNECT_HEADER_VALUE,
  validateJsonRpcRequestObject,
  WORKSPACE_OFFLINE,
  WS_CLOSE_REPLACED_BY_NEW_SESSION,
  X_ROBOTS_TAG_NOINDEX,
  type RelayEnvelope,
  type RelayHealthResponse,
} from "../src/index.js";

const EXPECTED_ROUTE_MCP = "/mcp";
const EXPECTED_ROUTE_MCP_PREFIX = "/mcp/";
const EXPECTED_ROUTE_WS = "/ws";
const EXPECTED_ROUTE_HEALTH = "/health";

const EXPECTED_HTTP_NO_CONTENT = 204;
const EXPECTED_HTTP_PAYLOAD_TOO_LARGE = 413;
const EXPECTED_HTTP_UNSUPPORTED_MEDIA_TYPE = 415;
const EXPECTED_HTTP_UPGRADE_REQUIRED = 426;
const EXPECTED_HTTP_GATEWAY_TIMEOUT = 504;

const WS_PRIVATE_CLOSE_CODE_MIN = 4000;
const WS_PRIVATE_CLOSE_CODE_MAX = 4999;
const ZERO_MS = 0;

const SAMPLE_REQUEST_ID = "req-1";
const SAMPLE_TIMESTAMP = 1700000000000;
const SAMPLE_OFFLINE_MESSAGE = "Workspace offline";
const EXPECTED_ENVELOPE_COUNT = 5;
const EXPECTED_CORS_MCP_HEADER_PROTOCOL_VERSION = "MCP-Protocol-Version";
const EXPECTED_CORS_MCP_HEADERS = [
  "Authorization",
  "Content-Type",
  "Accept",
  "Mcp-Session-Id",
  EXPECTED_CORS_MCP_HEADER_PROTOCOL_VERSION,
] as const;
const HEADER_LIST_SEPARATOR = ",";

describe("relay contracts", () => {
  it("exports canonical route paths and HTTP status codes", () => {
    expect(RELAY_ROUTE_MCP).toBe(EXPECTED_ROUTE_MCP);
    expect(RELAY_MCP_PATH_PREFIX).toBe(EXPECTED_ROUTE_MCP_PREFIX);
    expect(RELAY_ROUTE_WS).toBe(EXPECTED_ROUTE_WS);
    expect(RELAY_ROUTE_HEALTH).toBe(EXPECTED_ROUTE_HEALTH);

    expect(HTTP_STATUS_NO_CONTENT).toBe(EXPECTED_HTTP_NO_CONTENT);
    expect(HTTP_STATUS_PAYLOAD_TOO_LARGE).toBe(EXPECTED_HTTP_PAYLOAD_TOO_LARGE);
    expect(HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE).toBe(
      EXPECTED_HTTP_UNSUPPORTED_MEDIA_TYPE,
    );
    expect(HTTP_STATUS_UPGRADE_REQUIRED).toBe(EXPECTED_HTTP_UPGRADE_REQUIRED);
    expect(HTTP_STATUS_GATEWAY_TIMEOUT).toBe(EXPECTED_HTTP_GATEWAY_TIMEOUT);
    expect(HEADER_DIRPEEK_SESSION_ID).toBe("X-Dirpeek-Session-Id");
    expect(HEADER_DIRPEEK_RECONNECT).toBe("X-Dirpeek-Reconnect");
    expect(RELAY_WS_RECONNECT_HEADER_VALUE).toBe("1");
    expect(RELAY_WS_PONG_TIMEOUT_MS).toBeGreaterThan(ZERO_MS);
    expect(RELAY_WS_HANDSHAKE_TIMEOUT_MS).toBeGreaterThan(ZERO_MS);
    expect(MAX_SEARCH_PATTERN_LENGTH).toBeGreaterThan(ZERO_MS);
    expect(MAX_GITIGNORE_FILE_BYTES).toBeGreaterThan(ZERO_MS);
  });

  it("enforces coherent operational bounds and private WebSocket close code", () => {
    expect(MAX_RELAY_PAYLOAD_BYTES).toBeGreaterThan(MAX_RESPONSE_BYTE_BUDGET);
    expect(RELAY_REQUEST_TIMEOUT_MS).toBeGreaterThan(GIT_DIFF_TIMEOUT_MS);
    expect(RELAY_WS_HEARTBEAT_INTERVAL_MS).toBeGreaterThan(ZERO_MS);
    expect(WS_CLOSE_REPLACED_BY_NEW_SESSION).toBeGreaterThanOrEqual(
      WS_PRIVATE_CLOSE_CODE_MIN,
    );
    expect(WS_CLOSE_REPLACED_BY_NEW_SESSION).toBeLessThanOrEqual(
      WS_PRIVATE_CLOSE_CODE_MAX,
    );
    expect(RELAY_TIMEOUT).not.toBe(WORKSPACE_OFFLINE);
  });

  it("exports required security and no-index response headers", () => {
    expect(RELAY_SECURITY_HEADERS[HEADER_CACHE_CONTROL]).toBe(
      CACHE_CONTROL_NO_STORE,
    );
    expect(RELAY_SECURITY_HEADERS[HEADER_X_ROBOTS_TAG]).toBe(
      X_ROBOTS_TAG_NOINDEX,
    );
  });

  it("includes MCP-Protocol-Version and Streamable HTTP headers in CORS_ALLOW_HEADERS_MCP", () => {
    const allowedHeaders = CORS_ALLOW_HEADERS_MCP.split(
      HEADER_LIST_SEPARATOR,
    ).map((header) => header.trim());
    expect(allowedHeaders).toContain(EXPECTED_CORS_MCP_HEADER_PROTOCOL_VERSION);
    expect(allowedHeaders).toEqual([...EXPECTED_CORS_MCP_HEADERS]);
  });

  it("supports minimal liveness health response and all RelayEnvelope variants", () => {
    const health: RelayHealthResponse = { ok: true };
    expect(health).toEqual({ ok: true });

    const envelopes: readonly RelayEnvelope[] = [
      {
        type: RELAY_ENVELOPE_MCP_REQUEST,
        requestId: SAMPLE_REQUEST_ID,
        payload: {
          jsonrpc: JSON_RPC_VERSION,
          id: SAMPLE_REQUEST_ID,
          method: MCP_METHOD_PING,
        },
      },
      {
        type: RELAY_ENVELOPE_MCP_RESPONSE,
        requestId: SAMPLE_REQUEST_ID,
        payload: {
          jsonrpc: JSON_RPC_VERSION,
          id: SAMPLE_REQUEST_ID,
          result: {},
        },
      },
      {
        type: RELAY_ENVELOPE_PING,
        timestamp: SAMPLE_TIMESTAMP,
      },
      {
        type: RELAY_ENVELOPE_PONG,
        timestamp: SAMPLE_TIMESTAMP,
      },
      {
        type: RELAY_ENVELOPE_ERROR,
        requestId: SAMPLE_REQUEST_ID,
        code: WORKSPACE_OFFLINE,
        message: SAMPLE_OFFLINE_MESSAGE,
      },
    ];

    expect(envelopes).toHaveLength(EXPECTED_ENVELOPE_COUNT);
    expect(envelopes.map((envelope) => envelope.type)).toEqual([
      RELAY_ENVELOPE_MCP_REQUEST,
      RELAY_ENVELOPE_MCP_RESPONSE,
      RELAY_ENVELOPE_PING,
      RELAY_ENVELOPE_PONG,
      RELAY_ENVELOPE_ERROR,
    ]);
  });

  it("validates application/json Content-Type headers and JSON-RPC 2.0 request payloads consistently", () => {
    expect(isJsonContentTypeHeader("application/json")).toBe(true);
    expect(isJsonContentTypeHeader("APPLICATION/JSON; charset=utf-8")).toBe(
      true,
    );
    expect(isJsonContentTypeHeader("text/plain")).toBe(false);
    expect(isJsonContentTypeHeader(null)).toBe(false);
    expect(isJsonContentTypeHeader(undefined)).toBe(false);

    const validResult = validateJsonRpcRequestObject({
      jsonrpc: JSON_RPC_VERSION,
      id: SAMPLE_REQUEST_ID,
      method: MCP_METHOD_PING,
    });
    expect(validResult).toEqual({
      ok: true,
      request: {
        jsonrpc: JSON_RPC_VERSION,
        id: SAMPLE_REQUEST_ID,
        method: MCP_METHOD_PING,
      },
    });

    expect(
      validateJsonRpcRequestObject({
        jsonrpc: "1.0",
        id: SAMPLE_REQUEST_ID,
        method: MCP_METHOD_PING,
      }),
    ).toEqual({ ok: false, id: SAMPLE_REQUEST_ID });

    const encoder = new TextEncoder();
    const parseErr = parseJsonRpcRequestBytes(encoder.encode("{broken"));
    expect(parseErr.ok).toBe(false);
    if (!parseErr.ok) {
      expect(parseErr.code).toBe(PARSE_ERROR);
    }

    const invalidReq = parseJsonRpcRequestBytes(
      encoder.encode(JSON.stringify({ jsonrpc: JSON_RPC_VERSION, method: "" })),
    );
    expect(invalidReq.ok).toBe(false);
    if (!invalidReq.ok) {
      expect(invalidReq.code).toBe(INVALID_REQUEST);
    }
  });
});
