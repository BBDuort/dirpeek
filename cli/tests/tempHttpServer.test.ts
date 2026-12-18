import http from "node:http";
import {
  AUTH_BEARER_PREFIX,
  CACHE_CONTROL_NO_STORE,
  CONTENT_TYPE_JSON,
  CORS_ALLOW_HEADERS_MCP,
  CORS_ALLOW_METHODS_MCP,
  CORS_ALLOW_ORIGIN_ALL,
  CORS_MAX_AGE_SECONDS,
  HEADER_ACCESS_CONTROL_ALLOW_HEADERS,
  HEADER_ACCESS_CONTROL_ALLOW_METHODS,
  HEADER_ACCESS_CONTROL_ALLOW_ORIGIN,
  HEADER_ACCESS_CONTROL_MAX_AGE,
  HEADER_AUTHORIZATION,
  HEADER_CACHE_CONTROL,
  HEADER_CONTENT_TYPE,
  HEADER_X_ROBOTS_TAG,
  HTTP_STATUS_ACCEPTED,
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_METHOD_NOT_ALLOWED,
  HTTP_STATUS_NO_CONTENT,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_OK,
  HTTP_STATUS_PAYLOAD_TOO_LARGE,
  HTTP_STATUS_UNAUTHORIZED,
  INTERNAL_ERROR,
  INVALID_REQUEST,
  JSON_RPC_VERSION,
  MAX_RELAY_PAYLOAD_BYTES,
  MCP_METHOD_INITIALIZE,
  MCP_METHOD_INITIALIZED_NOTIFICATION,
  MCP_METHOD_PING,
  MCP_METHOD_TOOLS_CALL,
  MCP_METHOD_TOOLS_LIST,
  MCP_PROTOCOL_VERSION,
  PARSE_ERROR,
  RELAY_MCP_PATH_PREFIX,
  RELAY_ROUTE_HEALTH,
  RELAY_ROUTE_MCP,
  SERVER_NAME,
  TOOL_GIT_DIFF,
  TOOL_NAME_WORKSPACES,
  TOOL_OUTLINE,
  TOOL_READ_LINES,
  TOOL_SEARCH,
  TOOL_TREE,
  X_ROBOTS_TAG_NOINDEX,
  type JsonRpcErrorResponse,
  type JsonRpcSuccessResponse,
  type McpInitializeResult,
  type McpToolCallResult,
  type McpToolsListResult,
} from "@dirpeek/shared";
import { afterEach, describe, expect, it } from "vitest";
import { ONE, ZERO } from "../src/constants.js";
import { createMcpDispatcher, type McpDispatcher } from "../src/mcp/dispatcher.js";
import type { RelayAuditEvent } from "../src/relay/types.js";
import {
  LOCAL_MCP_ALLOW_HEADER_HEALTH,
  LOCAL_MCP_CONTENT_TYPE_JSON_MEDIA,
  LOCAL_MCP_HEADER_ALLOW,
  LOCAL_MCP_HTTP_METHOD_GET,
  LOCAL_MCP_HTTP_METHOD_OPTIONS,
  LOCAL_MCP_HTTP_METHOD_POST,
  LOCAL_MCP_HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
  LOCAL_MCP_LOOPBACK_HOST,
} from "../src/temp/constants.js";
import { createLocalMcpHttpServer } from "../src/temp/server.js";
import type { LocalMcpHttpServer } from "../src/temp/types.js";
import {
  createTempWorkspace,
  writeWorkspaceFile,
  type TempWorkspace,
} from "./helpers.js";

const TEST_TOKEN = "local-session-secret-token-xyz";
const TEST_TOKEN_WITH_SPECIAL_CHARS = "session+token/with spaces?and#chars";
const TEST_WRONG_TOKEN = "wrong-session-token-abc";
const TEST_SECRET_CONTENT = "SUPER_SECRET_ENV_VALUE_987654321";
const TEST_FILE_CONTENT = "line one hello\nline two unique-file-secret-marker\n";
const TEST_SEARCH_PATTERN = "unique-search-pattern-token-444";
const TEST_ID_INIT = 1;
const TEST_ID_LIST = 2;
const TEST_ID_TREE = 3;
const TEST_ID_READ = 4;
const TEST_ID_ENV = 5;
const TEST_ID_SEARCH = 6;
const TEST_TREE_DEPTH = 2;
const TEST_START_LINE = 1;
const TEST_END_LINE = 2;
const TEST_OVERSIZED_EXTRA_BYTES = 1024;
const TEST_STREAM_CHUNK_BYTES = 32768;
const TEST_SMALL_MAX_PAYLOAD_BYTES = 128;
const TEST_OUTBOUND_BLOB_LENGTH = 512;
const TEST_KEEPALIVE_REQUEST_COUNT = 3;
const TEST_STOP_MAX_MS = 2000;
const TEST_FIRST_INDEX = 0;

const workspaces: TempWorkspace[] = [];
const servers: LocalMcpHttpServer[] = [];

afterEach(async () => {
  while (servers.length > ZERO) {
    const server = servers.pop();
    if (server !== undefined) {
      await server.stop();
    }
  }
  while (workspaces.length > ZERO) {
    const ws = workspaces.pop();
    if (ws !== undefined) {
      await ws.cleanup();
    }
  }
});

async function makeWorkspace(): Promise<TempWorkspace> {
  const ws = await createTempWorkspace("dirpeek-temp-http-");
  workspaces.push(ws);
  await writeWorkspaceFile(ws.root, "src/notes.txt", TEST_FILE_CONTENT);
  await writeWorkspaceFile(ws.root, ".env", `API_KEY=${TEST_SECRET_CONTENT}\n`);
  return ws;
}

function registerServer(server: LocalMcpHttpServer): LocalMcpHttpServer {
  servers.push(server);
  return server;
}

function expectSecurityHeaders(headers: Headers): void {
  expect(headers.get(HEADER_CACHE_CONTROL)).toBe(CACHE_CONTROL_NO_STORE);
  expect(headers.get(HEADER_X_ROBOTS_TAG)).toBe(X_ROBOTS_TAG_NOINDEX);
}

async function postJson(
  url: string,
  body: unknown,
  extraHeaders?: Record<string, string>,
): Promise<Response> {
  return fetch(url, {
    method: LOCAL_MCP_HTTP_METHOD_POST,
    headers: {
      [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON,
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

function makeKeepAliveGetRequest(
  agent: http.Agent,
  url: string,
): Promise<{ readonly statusCode: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      url,
      {
        method: LOCAL_MCP_HTTP_METHOD_GET,
        agent,
        headers: {
          Connection: "keep-alive",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? ZERO,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("Local loopback Streamable HTTP MCP server", () => {
  it("fails closed when configured with an empty or whitespace session token", async () => {
    const ws = await makeWorkspace();
    const dispatcher = await createMcpDispatcher(ws.root);

    expect(() =>
      createLocalMcpHttpServer({
        dispatcher,
        token: "",
      }),
    ).toThrow();

    expect(() =>
      createLocalMcpHttpServer({
        dispatcher,
        token: "   \t\n  ",
      }),
    ).toThrow();
  });

  it("handles GET /health and rejects POST /health with 405 and no CORS", async () => {
    const ws = await makeWorkspace();
    const dispatcher = await createMcpDispatcher(ws.root);
    const server = registerServer(
      createLocalMcpHttpServer({
        dispatcher,
        token: TEST_TOKEN,
      }),
    );

    expect(server.getEndpointInfo()).toBeNull();
    const endpoint = await server.start();
    expect(endpoint.host).toBe(LOCAL_MCP_LOOPBACK_HOST);
    expect(endpoint.port).toBeGreaterThan(ZERO);
    expect(endpoint.baseUrl).toBe(
      `http://${LOCAL_MCP_LOOPBACK_HOST}:${endpoint.port}`,
    );
    expect(endpoint.mcpUrl).toBe(
      `${endpoint.baseUrl}${RELAY_MCP_PATH_PREFIX}${encodeURIComponent(TEST_TOKEN)}`,
    );
    expect(server.getEndpointInfo()).toEqual(endpoint);

    const healthGet = await fetch(`${endpoint.baseUrl}${RELAY_ROUTE_HEALTH}`);
    expect(healthGet.status).toBe(HTTP_STATUS_OK);
    expectSecurityHeaders(healthGet.headers);
    expect(healthGet.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBeNull();
    expect(await healthGet.json()).toEqual({ ok: true });

    const healthPost = await fetch(`${endpoint.baseUrl}${RELAY_ROUTE_HEALTH}`, {
      method: LOCAL_MCP_HTTP_METHOD_POST,
    });
    expect(healthPost.status).toBe(HTTP_STATUS_METHOD_NOT_ALLOWED);
    expect(healthPost.headers.get(LOCAL_MCP_HEADER_ALLOW)).toBe(
      LOCAL_MCP_ALLOW_HEADER_HEALTH,
    );
    expectSecurityHeaders(healthPost.headers);
    expect(
      healthPost.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN),
    ).toBeNull();
    expect(await healthPost.text()).toBe("");
  });

  it("returns blank 404 with security headers and no CORS for unknown routes and multi-segment /mcp paths", async () => {
    const ws = await makeWorkspace();
    const dispatcher = await createMcpDispatcher(ws.root);
    const server = registerServer(
      createLocalMcpHttpServer({
        dispatcher,
        token: TEST_TOKEN,
      }),
    );
    const endpoint = await server.start();

    const unknownPaths = ["/", "/unknown", "/mcp/", "/mcp/a/b", "/ws"];
    for (const routePath of unknownPaths) {
      const response = await fetch(`${endpoint.baseUrl}${routePath}`);
      expect(response.status).toBe(HTTP_STATUS_NOT_FOUND);
      expectSecurityHeaders(response.headers);
      expect(
        response.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN),
      ).toBeNull();
      expect(await response.text()).toBe("");
    }
  });

  it("handles CORS preflight on /mcp and /mcp/<token> and returns 405 with CORS on GET /mcp", async () => {
    const ws = await makeWorkspace();
    const dispatcher = await createMcpDispatcher(ws.root);
    const server = registerServer(
      createLocalMcpHttpServer({
        dispatcher,
        token: TEST_TOKEN,
      }),
    );
    const endpoint = await server.start();

    const preflightUrls = [
      `${endpoint.baseUrl}${RELAY_ROUTE_MCP}`,
      endpoint.mcpUrl,
    ];
    for (const url of preflightUrls) {
      const res = await fetch(url, {
        method: LOCAL_MCP_HTTP_METHOD_OPTIONS,
      });
      expect(res.status).toBe(HTTP_STATUS_NO_CONTENT);
      expectSecurityHeaders(res.headers);
      expect(res.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBe(
        CORS_ALLOW_ORIGIN_ALL,
      );
      expect(res.headers.get(HEADER_ACCESS_CONTROL_ALLOW_METHODS)).toBe(
        CORS_ALLOW_METHODS_MCP,
      );
      expect(res.headers.get(HEADER_ACCESS_CONTROL_ALLOW_HEADERS)).toBe(
        CORS_ALLOW_HEADERS_MCP,
      );
      expect(res.headers.get(HEADER_ACCESS_CONTROL_ALLOW_HEADERS)).toContain(
        "MCP-Protocol-Version",
      );
      expect(res.headers.get(HEADER_ACCESS_CONTROL_MAX_AGE)).toBe(
        String(CORS_MAX_AGE_SECONDS),
      );
      expect(await res.text()).toBe("");
    }

    const getMcp = await fetch(`${endpoint.baseUrl}${RELAY_ROUTE_MCP}`);
    expect(getMcp.status).toBe(HTTP_STATUS_METHOD_NOT_ALLOWED);
    expect(getMcp.headers.get(LOCAL_MCP_HEADER_ALLOW)).toBe(
      CORS_ALLOW_METHODS_MCP,
    );
    expect(getMcp.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBe(
      CORS_ALLOW_ORIGIN_ALL,
    );
    expectSecurityHeaders(getMcp.headers);

    const getMcpToken = await fetch(endpoint.mcpUrl);
    expect(getMcpToken.status).toBe(HTTP_STATUS_METHOD_NOT_ALLOWED);
    expect(getMcpToken.headers.get(LOCAL_MCP_HEADER_ALLOW)).toBe(
      CORS_ALLOW_METHODS_MCP,
    );
    expect(getMcpToken.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBe(
      CORS_ALLOW_ORIGIN_ALL,
    );
    expectSecurityHeaders(getMcpToken.headers);
  });

  it("rejects unauthorized requests with 401 across missing, wrong, query-string, and mismatched credentials", async () => {
    const ws = await makeWorkspace();
    const dispatcher = await createMcpDispatcher(ws.root);
    const server = registerServer(
      createLocalMcpHttpServer({
        dispatcher,
        token: TEST_TOKEN,
      }),
    );
    const endpoint = await server.start();
    const pingPayload = {
      jsonrpc: JSON_RPC_VERSION,
      id: TEST_ID_INIT,
      method: MCP_METHOD_PING,
    };

    const missingAuth = await postJson(
      `${endpoint.baseUrl}${RELAY_ROUTE_MCP}`,
      pingPayload,
    );
    expect(missingAuth.status).toBe(HTTP_STATUS_UNAUTHORIZED);
    expectSecurityHeaders(missingAuth.headers);

    const wrongPathToken = await postJson(
      `${endpoint.baseUrl}${RELAY_MCP_PATH_PREFIX}${TEST_WRONG_TOKEN}`,
      pingPayload,
    );
    expect(wrongPathToken.status).toBe(HTTP_STATUS_UNAUTHORIZED);

    const wrongBearerToken = await postJson(
      `${endpoint.baseUrl}${RELAY_ROUTE_MCP}`,
      pingPayload,
      {
        [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${TEST_WRONG_TOKEN}`,
      },
    );
    expect(wrongBearerToken.status).toBe(HTTP_STATUS_UNAUTHORIZED);

    const queryToken = await postJson(
      `${endpoint.baseUrl}${RELAY_ROUTE_MCP}?token=${encodeURIComponent(TEST_TOKEN)}`,
      pingPayload,
    );
    expect(queryToken.status).toBe(HTTP_STATUS_UNAUTHORIZED);

    const pathWithQuery = await postJson(
      `${endpoint.mcpUrl}?extra=1`,
      pingPayload,
    );
    expect(pathWithQuery.status).toBe(HTTP_STATUS_UNAUTHORIZED);

    const bearerWithQuery = await postJson(
      `${endpoint.baseUrl}${RELAY_ROUTE_MCP}?extra=1`,
      pingPayload,
      {
        [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${TEST_TOKEN}`,
      },
    );
    expect(bearerWithQuery.status).toBe(HTTP_STATUS_UNAUTHORIZED);

    const mismatchedBearer = await postJson(endpoint.mcpUrl, pingPayload, {
      [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${TEST_WRONG_TOKEN}`,
    });
    expect(mismatchedBearer.status).toBe(HTTP_STATUS_UNAUTHORIZED);

    const mismatchedPath = await postJson(
      `${endpoint.baseUrl}${RELAY_MCP_PATH_PREFIX}${TEST_WRONG_TOKEN}`,
      pingPayload,
      {
        [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${TEST_TOKEN}`,
      },
    );
    expect(mismatchedPath.status).toBe(HTTP_STATUS_UNAUTHORIZED);

    const bothMatching = await postJson(endpoint.mcpUrl, pingPayload, {
      [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${TEST_TOKEN}`,
    });
    expect(bothMatching.status).toBe(HTTP_STATUS_OK);
  });

  it("executes full MCP sequences via both /mcp/<token> (including URL-encoded tokens) and Authorization Bearer", async () => {
    const ws = await makeWorkspace();
    const dispatcher = await createMcpDispatcher(ws.root);
    const server = registerServer(
      createLocalMcpHttpServer({
        dispatcher,
        token: TEST_TOKEN_WITH_SPECIAL_CHARS,
      }),
    );
    const endpoint = await server.start();

    const modes = [
      {
        url: endpoint.mcpUrl,
        headers: {} as Record<string, string>,
      },
      {
        url: `${endpoint.baseUrl}${RELAY_ROUTE_MCP}`,
        headers: {
          [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${TEST_TOKEN_WITH_SPECIAL_CHARS}`,
        },
      },
    ];

    for (const mode of modes) {
      const initRes = await postJson(
        mode.url,
        {
          jsonrpc: JSON_RPC_VERSION,
          id: TEST_ID_INIT,
          method: MCP_METHOD_INITIALIZE,
          params: {},
        },
        mode.headers,
      );
      expect(initRes.status).toBe(HTTP_STATUS_OK);
      expectSecurityHeaders(initRes.headers);
      expect(initRes.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBe(
        CORS_ALLOW_ORIGIN_ALL,
      );
      const initBody = (await initRes.json()) as JsonRpcSuccessResponse;
      const initResult = initBody.result as McpInitializeResult;
      expect(initResult.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
      expect(initResult.serverInfo.name).toBe(SERVER_NAME);

      const notifRes = await postJson(
        mode.url,
        {
          jsonrpc: JSON_RPC_VERSION,
          method: MCP_METHOD_INITIALIZED_NOTIFICATION,
        },
        mode.headers,
      );
      expect(notifRes.status).toBe(HTTP_STATUS_ACCEPTED);
      expectSecurityHeaders(notifRes.headers);
      expect(notifRes.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBe(
        CORS_ALLOW_ORIGIN_ALL,
      );
      expect(await notifRes.text()).toBe("");

      const listRes = await postJson(
        mode.url,
        {
          jsonrpc: JSON_RPC_VERSION,
          id: TEST_ID_LIST,
          method: MCP_METHOD_TOOLS_LIST,
        },
        mode.headers,
      );
      expect(listRes.status).toBe(HTTP_STATUS_OK);
      const listBody = (await listRes.json()) as JsonRpcSuccessResponse;
      const listResult = listBody.result as McpToolsListResult;
      expect(listResult.tools.map((tool) => tool.name)).toEqual([
        TOOL_TREE,
        TOOL_SEARCH,
        TOOL_READ_LINES,
        TOOL_GIT_DIFF,
        TOOL_OUTLINE,
        TOOL_NAME_WORKSPACES,
      ]);

      const treeRes = await postJson(
        mode.url,
        {
          jsonrpc: JSON_RPC_VERSION,
          id: TEST_ID_TREE,
          method: MCP_METHOD_TOOLS_CALL,
          params: {
            name: TOOL_TREE,
            arguments: { depth: TEST_TREE_DEPTH },
          },
        },
        mode.headers,
      );
      expect(treeRes.status).toBe(HTTP_STATUS_OK);
      const treeBody = (await treeRes.json()) as JsonRpcSuccessResponse;
      const treeResult = treeBody.result as McpToolCallResult;
      expect(treeResult.isError).toBeUndefined();
      expect(treeResult.content[TEST_FIRST_INDEX]?.text).toBe(".\n  src/\n    notes.txt");

      const readRes = await postJson(
        mode.url,
        {
          jsonrpc: JSON_RPC_VERSION,
          id: TEST_ID_READ,
          method: MCP_METHOD_TOOLS_CALL,
          params: {
            name: TOOL_READ_LINES,
            arguments: {
              items: [
                {
                  path: "src/notes.txt",
                  startLine: TEST_START_LINE,
                  endLine: TEST_END_LINE,
                },
              ],
            },
          },
        },
        mode.headers,
      );
      expect(readRes.status).toBe(HTTP_STATUS_OK);
      const readBody = (await readRes.json()) as JsonRpcSuccessResponse;
      const readResult = readBody.result as McpToolCallResult;
      expect(readResult.isError).toBeUndefined();
      expect(readResult.content[TEST_FIRST_INDEX]?.text).toBe(
        "=== src/notes.txt [L1-2/2] ===\nL1: line one hello\nL2: line two unique-file-secret-marker",
      );

      const envRes = await postJson(
        mode.url,
        {
          jsonrpc: JSON_RPC_VERSION,
          id: TEST_ID_ENV,
          method: MCP_METHOD_TOOLS_CALL,
          params: {
            name: TOOL_READ_LINES,
            arguments: {
              items: [{ path: ".env" }],
            },
          },
        },
        mode.headers,
      );
      expect(envRes.status).toBe(HTTP_STATUS_OK);
      const envText = await envRes.text();
      expect(envText).not.toContain(TEST_SECRET_CONTENT);
      const envBody = JSON.parse(envText) as JsonRpcSuccessResponse;
      const envResult = envBody.result as McpToolCallResult;
      expect(envResult.isError).toBe(true);
    }
  });

  it("enforces Content-Type 415, JSON/JSON-RPC 400 validation, inbound 413 cap, and outbound byte cap", async () => {
    const ws = await makeWorkspace();
    const dispatcher = await createMcpDispatcher(ws.root);
    const server = registerServer(
      createLocalMcpHttpServer({
        dispatcher,
        token: TEST_TOKEN,
      }),
    );
    const endpoint = await server.start();

    const wrongContentType = await fetch(endpoint.mcpUrl, {
      method: LOCAL_MCP_HTTP_METHOD_POST,
      headers: {
        [HEADER_CONTENT_TYPE]: "text/plain",
      },
      body: JSON.stringify({
        jsonrpc: JSON_RPC_VERSION,
        id: TEST_ID_INIT,
        method: MCP_METHOD_PING,
      }),
    });
    expect(wrongContentType.status).toBe(
      LOCAL_MCP_HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
    );
    expectSecurityHeaders(wrongContentType.headers);

    const missingContentType = await fetch(endpoint.mcpUrl, {
      method: LOCAL_MCP_HTTP_METHOD_POST,
      body: "{}",
    });
    expect(missingContentType.status).toBe(
      LOCAL_MCP_HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
    );

    const invalidJson = await fetch(endpoint.mcpUrl, {
      method: LOCAL_MCP_HTTP_METHOD_POST,
      headers: {
        [HEADER_CONTENT_TYPE]: LOCAL_MCP_CONTENT_TYPE_JSON_MEDIA,
      },
      body: "{not-valid-json",
    });
    expect(invalidJson.status).toBe(HTTP_STATUS_BAD_REQUEST);
    const parseErrBody = (await invalidJson.json()) as JsonRpcErrorResponse;
    expect(parseErrBody.error.code).toBe(PARSE_ERROR);

    const invalidShapes: unknown[] = [
      [],
      { jsonrpc: "1.0", id: TEST_ID_INIT, method: MCP_METHOD_PING },
      { jsonrpc: JSON_RPC_VERSION, id: TEST_ID_INIT, method: "" },
      { jsonrpc: JSON_RPC_VERSION, id: { bad: true }, method: MCP_METHOD_PING },
      {
        jsonrpc: JSON_RPC_VERSION,
        id: TEST_ID_INIT,
        method: MCP_METHOD_PING,
        params: ["not-an-object"],
      },
    ];
    for (const shape of invalidShapes) {
      const badShapeRes = await postJson(endpoint.mcpUrl, shape);
      expect(badShapeRes.status).toBe(HTTP_STATUS_BAD_REQUEST);
      const errBody = (await badShapeRes.json()) as JsonRpcErrorResponse;
      expect(errBody.error.code).toBe(INVALID_REQUEST);
    }

    const oversizedBody = JSON.stringify({
      jsonrpc: JSON_RPC_VERSION,
      id: TEST_ID_INIT,
      method: MCP_METHOD_PING,
      params: {
        pad: "x".repeat(MAX_RELAY_PAYLOAD_BYTES + TEST_OVERSIZED_EXTRA_BYTES),
      },
    });
    const oversizedRes = await fetch(endpoint.mcpUrl, {
      method: LOCAL_MCP_HTTP_METHOD_POST,
      headers: {
        [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON,
      },
      body: oversizedBody,
    });
    expect(oversizedRes.status).toBe(HTTP_STATUS_PAYLOAD_TOO_LARGE);
    const oversizedErr = (await oversizedRes.json()) as JsonRpcErrorResponse;
    expect(oversizedErr.error.code).toBe(INVALID_REQUEST);

    const totalStreamChunks =
      Math.ceil(MAX_RELAY_PAYLOAD_BYTES / TEST_STREAM_CHUNK_BYTES) + ONE;
    let emittedChunks = ZERO;
    const chunkPayload = new Uint8Array(TEST_STREAM_CHUNK_BYTES).fill(
      "a".charCodeAt(TEST_FIRST_INDEX),
    );
    const streamingBody = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (emittedChunks >= totalStreamChunks) {
          controller.close();
          return;
        }
        emittedChunks += ONE;
        controller.enqueue(chunkPayload);
      },
    });
    const streamedOversizedRes = await fetch(endpoint.mcpUrl, {
      method: LOCAL_MCP_HTTP_METHOD_POST,
      headers: {
        [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON,
      },
      body: streamingBody,
      duplex: "half",
    } as RequestInit);
    expect(streamedOversizedRes.status).toBe(HTTP_STATUS_PAYLOAD_TOO_LARGE);

    const oversizedDispatcher: McpDispatcher = {
      canonicalRoot: ws.root,
      workspaceName: "workspace",
      async dispatch() {
        return {
          jsonrpc: JSON_RPC_VERSION,
          id: TEST_ID_INIT,
          result: {
            blob: "z".repeat(TEST_OUTBOUND_BLOB_LENGTH),
          },
        };
      },
    };
    const boundedServer = registerServer(
      createLocalMcpHttpServer({
        dispatcher: oversizedDispatcher,
        token: TEST_TOKEN,
        maxPayloadBytes: TEST_SMALL_MAX_PAYLOAD_BYTES,
      }),
    );
    const boundedEndpoint = await boundedServer.start();
    const boundedRes = await postJson(boundedEndpoint.mcpUrl, {
      jsonrpc: JSON_RPC_VERSION,
      id: TEST_ID_INIT,
      method: MCP_METHOD_PING,
    });
    expect(boundedRes.status).toBe(HTTP_STATUS_OK);
    const boundedErr = (await boundedRes.json()) as JsonRpcErrorResponse;
    expect(boundedErr.error.code).toBe(INTERNAL_ERROR);
    expect(boundedErr.id).toBe(TEST_ID_INIT);
  });

  it("emits structured audit events without leaking file contents, search patterns, or the session token", async () => {
    const ws = await makeWorkspace();
    const dispatcher = await createMcpDispatcher(ws.root);
    const auditEvents: RelayAuditEvent[] = [];
    const server = registerServer(
      createLocalMcpHttpServer({
        dispatcher,
        token: TEST_TOKEN,
        onAuditEvent(event) {
          auditEvents.push(event);
        },
      }),
    );
    const endpoint = await server.start();

    await postJson(endpoint.mcpUrl, {
      jsonrpc: JSON_RPC_VERSION,
      method: MCP_METHOD_INITIALIZED_NOTIFICATION,
    });
    await postJson(endpoint.mcpUrl, {
      jsonrpc: JSON_RPC_VERSION,
      id: TEST_ID_READ,
      method: MCP_METHOD_TOOLS_CALL,
      params: {
        name: TOOL_READ_LINES,
        arguments: {
          items: [
            {
              path: "src/notes.txt",
              startLine: TEST_START_LINE,
              endLine: TEST_END_LINE,
            },
          ],
        },
      },
    });
    await postJson(endpoint.mcpUrl, {
      jsonrpc: JSON_RPC_VERSION,
      id: TEST_ID_SEARCH,
      method: MCP_METHOD_TOOLS_CALL,
      params: {
        name: TOOL_SEARCH,
        arguments: {
          pattern: TEST_SEARCH_PATTERN,
          subpath: "src",
        },
      },
    });
    await postJson(endpoint.mcpUrl, {
      jsonrpc: JSON_RPC_VERSION,
      id: TEST_ID_ENV,
      method: MCP_METHOD_TOOLS_CALL,
      params: {
        name: TOOL_READ_LINES,
        arguments: {
          items: [{ path: ".env" }],
        },
      },
    });

    const notifEvent = auditEvents.find(
      (event) => event.method === MCP_METHOD_INITIALIZED_NOTIFICATION,
    );
    expect(notifEvent?.isNotification).toBe(true);
    expect(notifEvent?.status).toBe("ok");
    expect(notifEvent?.responseBytes).toBe(ZERO);

    const readEvent = auditEvents.find(
      (event) =>
        event.toolName === TOOL_READ_LINES && event.summary === "src/notes.txt:1-2",
    );
    expect(readEvent?.status).toBe("ok");
    expect(readEvent?.responseBytes).toBeGreaterThan(ZERO);

    const searchEvent = auditEvents.find(
      (event) => event.toolName === TOOL_SEARCH,
    );
    expect(searchEvent?.summary).toContain("subpath=src");
    expect(searchEvent?.status).toBe("ok");

    const envEvent = auditEvents.find(
      (event) => event.toolName === TOOL_READ_LINES && event.summary === ".env",
    );
    expect(envEvent?.status).toBe("error");

    const serializedAudit = JSON.stringify(auditEvents);
    expect(serializedAudit).not.toContain(TEST_FILE_CONTENT);
    expect(serializedAudit).not.toContain("unique-file-secret-marker");
    expect(serializedAudit).not.toContain(TEST_SECRET_CONTENT);
    expect(serializedAudit).not.toContain(TEST_SEARCH_PATTERN);
    expect(serializedAudit).not.toContain(TEST_TOKEN);
  });

  it("stops cleanly and idempotently even after keep-alive HTTP requests", async () => {
    const ws = await makeWorkspace();
    const dispatcher = await createMcpDispatcher(ws.root);
    const server = registerServer(
      createLocalMcpHttpServer({
        dispatcher,
        token: TEST_TOKEN,
      }),
    );
    const endpoint = await server.start();
    const keepAliveAgent = new http.Agent({ keepAlive: true });

    try {
      for (let index = ZERO; index < TEST_KEEPALIVE_REQUEST_COUNT; index += ONE) {
        const result = await makeKeepAliveGetRequest(
          keepAliveAgent,
          `${endpoint.baseUrl}${RELAY_ROUTE_HEALTH}`,
        );
        expect(result.statusCode).toBe(HTTP_STATUS_OK);
        expect(JSON.parse(result.body)).toEqual({ ok: true });
      }

      const startedStopAtMs = Date.now();
      await server.stop();
      const stopDurationMs = Date.now() - startedStopAtMs;
      expect(stopDurationMs).toBeLessThan(TEST_STOP_MAX_MS);
      expect(server.getEndpointInfo()).toBeNull();

      await server.stop();
      expect(server.getEndpointInfo()).toBeNull();
    } finally {
      keepAliveAgent.destroy();
    }
  });
});
