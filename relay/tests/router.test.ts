import {
  AUTH_BEARER_PREFIX,
  CORS_ALLOW_HEADERS_MCP,
  CORS_ALLOW_METHODS_MCP,
  CORS_ALLOW_ORIGIN_ALL,
  CORS_MAX_AGE_SECONDS,
  HEADER_ACCESS_CONTROL_ALLOW_HEADERS,
  HEADER_ACCESS_CONTROL_ALLOW_METHODS,
  HEADER_ACCESS_CONTROL_ALLOW_ORIGIN,
  HEADER_ACCESS_CONTROL_MAX_AGE,
  HEADER_AUTHORIZATION,
  HEADER_CONTENT_TYPE,
  HEADER_UPGRADE,
  HTTP_STATUS_METHOD_NOT_ALLOWED,
  HTTP_STATUS_NO_CONTENT,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_OK,
  HTTP_STATUS_SERVICE_UNAVAILABLE,
  HTTP_STATUS_UNAUTHORIZED,
  HTTP_STATUS_UPGRADE_REQUIRED,
  JSON_RPC_VERSION,
  MCP_METHOD_PING,
  RELAY_MCP_PATH_PREFIX,
  RELAY_ROUTE_HEALTH,
  RELAY_ROUTE_MCP,
  RELAY_ROUTE_WS,
  WEBSOCKET_UPGRADE_VALUE,
  type RelayHealthResponse,
} from "@dirpeek/shared";
import { describe, expect, it } from "vitest";
import {
  HEADER_ALLOW,
  HTTP_METHOD_GET,
  HTTP_METHOD_OPTIONS,
  HTTP_METHOD_POST,
  HTTP_STATUS_SWITCHING_PROTOCOLS,
  INTERNAL_RELAY_MCP_URL,
  ONE,
  ZERO,
} from "../src/constants.js";
import {
  assertSecurityHeaders,
  createRelayHarness,
  TEST_ORIGIN,
  TEST_SECRET,
  TEST_WRONG_SECRET,
} from "./helpers.js";

const HTTP_METHOD_DELETE = "DELETE";
const HTTP_METHOD_PUT = "PUT";
const EMPTY_BODY = "";
const WHITESPACE_SECRET = "   ";
const ENCODED_SECRET_RAW = "secret+with/slash=1";
const INVALID_PERCENT_SEGMENT = "%E0%A4%A";
const HEADER_MCP_PROTOCOL_VERSION = "MCP-Protocol-Version";
const PING_REQUEST = {
  jsonrpc: JSON_RPC_VERSION,
  id: ONE,
  method: MCP_METHOD_PING,
};

describe("relay router and authentication", () => {
  it("fails closed with dark 404 on unknown routes and exposes only security headers", async () => {
    const harness = createRelayHarness();
    const unknownPaths = [
      "/",
      "/unknown",
      "/robots.txt",
      "/mcp/",
      "/mcp/part1/part2",
      "/view/ephemeral-token",
    ];

    for (const pathname of unknownPaths) {
      const response = await harness.dispatch(
        new Request(`${TEST_ORIGIN}${pathname}`, { method: HTTP_METHOD_GET }),
      );
      expect(response.status).toBe(HTTP_STATUS_NOT_FOUND);
      expect(await response.text()).toBe(EMPTY_BODY);
      assertSecurityHeaders(response);
      expect(response.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBeNull();
    }

    expect(harness.forwardedRequests).toHaveLength(ZERO);
  });

  it("returns 405 with Allow, security headers, and MCP-only CORS on disallowed methods", async () => {
    const harness = createRelayHarness();
    const disallowedCases = [
      { path: RELAY_ROUTE_HEALTH, method: HTTP_METHOD_POST, expectCors: false },
      {
        path: RELAY_ROUTE_HEALTH,
        method: HTTP_METHOD_DELETE,
        expectCors: false,
      },
      { path: RELAY_ROUTE_MCP, method: HTTP_METHOD_GET, expectCors: true },
      { path: RELAY_ROUTE_MCP, method: HTTP_METHOD_DELETE, expectCors: true },
      {
        path: `${RELAY_MCP_PATH_PREFIX}${TEST_SECRET}`,
        method: HTTP_METHOD_GET,
        expectCors: true,
      },
      {
        path: `${RELAY_MCP_PATH_PREFIX}${TEST_SECRET}`,
        method: HTTP_METHOD_DELETE,
        expectCors: true,
      },
      { path: RELAY_ROUTE_WS, method: HTTP_METHOD_POST, expectCors: false },
      { path: RELAY_ROUTE_WS, method: HTTP_METHOD_PUT, expectCors: false },
    ];

    for (const testCase of disallowedCases) {
      const response = await harness.dispatch(
        new Request(`${TEST_ORIGIN}${testCase.path}`, {
          method: testCase.method,
        }),
      );
      expect(response.status).toBe(HTTP_STATUS_METHOD_NOT_ALLOWED);
      expect(await response.text()).toBe(EMPTY_BODY);
      expect(response.headers.get(HEADER_ALLOW)).toBeTruthy();
      assertSecurityHeaders(response);
      if (testCase.expectCors) {
        expect(response.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBe(
          CORS_ALLOW_ORIGIN_ALL,
        );
      } else {
        expect(
          response.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN),
        ).toBeNull();
      }
    }
  });

  it("returns minimal liveness JSON on GET /health without exposing state, secrets, or CORS headers", async () => {
    const harnessWithoutSecret = createRelayHarness(null);
    const response = await harnessWithoutSecret.dispatch(
      new Request(`${TEST_ORIGIN}${RELAY_ROUTE_HEALTH}`, {
        method: HTTP_METHOD_GET,
      }),
    );

    expect(response.status).toBe(HTTP_STATUS_OK);
    assertSecurityHeaders(response);
    expect(response.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBeNull();
    expect(response.headers.get(HEADER_CONTENT_TYPE)).toContain(
      "application/json",
    );
    const body = (await response.json()) as RelayHealthResponse;
    expect(body).toEqual({ ok: true });
    expect(Object.keys(body)).toEqual(["ok"]);
    expect(harnessWithoutSecret.forwardedRequests).toHaveLength(ZERO);
  });

  it("handles OPTIONS CORS preflight on /mcp and /mcp/<secret> with 204 including MCP-Protocol-Version", async () => {
    const harness = createRelayHarness();
    const preflightPaths = [
      RELAY_ROUTE_MCP,
      `${RELAY_MCP_PATH_PREFIX}${TEST_SECRET}`,
    ];

    for (const pathname of preflightPaths) {
      const response = await harness.dispatch(
        new Request(`${TEST_ORIGIN}${pathname}`, {
          method: HTTP_METHOD_OPTIONS,
        }),
      );
      expect(response.status).toBe(HTTP_STATUS_NO_CONTENT);
      expect(await response.text()).toBe(EMPTY_BODY);
      assertSecurityHeaders(response);
      expect(response.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBe(
        CORS_ALLOW_ORIGIN_ALL,
      );
      expect(response.headers.get(HEADER_ACCESS_CONTROL_ALLOW_METHODS)).toBe(
        CORS_ALLOW_METHODS_MCP,
      );
      expect(response.headers.get(HEADER_ACCESS_CONTROL_ALLOW_HEADERS)).toBe(
        CORS_ALLOW_HEADERS_MCP,
      );
      expect(
        response.headers.get(HEADER_ACCESS_CONTROL_ALLOW_HEADERS),
      ).toContain(HEADER_MCP_PROTOCOL_VERSION);
      expect(response.headers.get(HEADER_ACCESS_CONTROL_MAX_AGE)).toBe(
        String(CORS_MAX_AGE_SECONDS),
      );
    }
  });

  it("authenticates /mcp via Bearer header or /mcp/<secret> path and strips secrets before forwarding", async () => {
    const harness = createRelayHarness(ENCODED_SECRET_RAW);

    const bearerResponse = await harness.sendMcp(PING_REQUEST, {
      secret: ENCODED_SECRET_RAW,
    });
    expect(bearerResponse.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
    assertSecurityHeaders(bearerResponse);

    const encodedSegment = encodeURIComponent(ENCODED_SECRET_RAW);
    const pathResponse = await harness.sendMcp(PING_REQUEST, {
      path: `${RELAY_MCP_PATH_PREFIX}${encodedSegment}`,
      secret: null,
    });
    expect(pathResponse.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
    assertSecurityHeaders(pathResponse);

    const forwarded = harness.forwardedRequests[ONE];
    expect(forwarded?.url).toBe(INTERNAL_RELAY_MCP_URL);
    expect(forwarded?.headers.get(HEADER_AUTHORIZATION)).toBeNull();
  });

  it("rejects wrong secrets, malformed auth headers, query-string tokens, and missing DIRPEEK_SECRET", async () => {
    const harness = createRelayHarness();

    const wrongBearer = await harness.sendMcp(PING_REQUEST, {
      secret: TEST_WRONG_SECRET,
    });
    expect(wrongBearer.status).toBe(HTTP_STATUS_UNAUTHORIZED);
    assertSecurityHeaders(wrongBearer);

    const missingAuth = await harness.sendMcp(PING_REQUEST, { secret: null });
    expect(missingAuth.status).toBe(HTTP_STATUS_UNAUTHORIZED);
    assertSecurityHeaders(missingAuth);

    const malformedScheme = await harness.sendMcp(PING_REQUEST, {
      secret: null,
      headers: { [HEADER_AUTHORIZATION]: `Basic ${TEST_SECRET}` },
    });
    expect(malformedScheme.status).toBe(HTTP_STATUS_UNAUTHORIZED);

    const wrongPathSecret = await harness.sendMcp(PING_REQUEST, {
      path: `${RELAY_MCP_PATH_PREFIX}${TEST_WRONG_SECRET}`,
      secret: null,
    });
    expect(wrongPathSecret.status).toBe(HTTP_STATUS_UNAUTHORIZED);

    const invalidEncodedPath = await harness.sendMcp(PING_REQUEST, {
      path: `${RELAY_MCP_PATH_PREFIX}${INVALID_PERCENT_SEGMENT}`,
      secret: null,
    });
    expect(invalidEncodedPath.status).toBe(HTTP_STATUS_UNAUTHORIZED);

    const mismatchedHeaderAndPath = await harness.sendMcp(PING_REQUEST, {
      path: `${RELAY_MCP_PATH_PREFIX}${TEST_SECRET}`,
      secret: TEST_WRONG_SECRET,
    });
    expect(mismatchedHeaderAndPath.status).toBe(HTTP_STATUS_UNAUTHORIZED);

    const queryTokenCases = [
      await harness.sendMcp(PING_REQUEST, {
        path: `${RELAY_ROUTE_MCP}?token=${TEST_SECRET}`,
        secret: null,
      }),
      await harness.sendMcp(PING_REQUEST, {
        path: `${RELAY_ROUTE_MCP}?secret=${TEST_SECRET}`,
        secret: TEST_SECRET,
      }),
      await harness.sendMcp(PING_REQUEST, {
        path: `${RELAY_MCP_PATH_PREFIX}${TEST_SECRET}?token=${TEST_SECRET}`,
        secret: null,
      }),
      await harness.dispatch(
        new Request(`${TEST_ORIGIN}${RELAY_ROUTE_WS}?token=${TEST_SECRET}`, {
          method: HTTP_METHOD_GET,
          headers: {
            [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${TEST_SECRET}`,
            [HEADER_UPGRADE]: WEBSOCKET_UPGRADE_VALUE,
          },
        }),
      ),
    ];

    for (const response of queryTokenCases) {
      expect(response.status).toBe(HTTP_STATUS_UNAUTHORIZED);
      assertSecurityHeaders(response);
    }

    const missingSecretHarness = createRelayHarness(null);
    const blankSecretHarness = createRelayHarness(WHITESPACE_SECRET);
    for (const unconfigured of [missingSecretHarness, blankSecretHarness]) {
      const mcpResp = await unconfigured.sendMcp(PING_REQUEST, {
        secret: TEST_SECRET,
      });
      expect(mcpResp.status).toBe(HTTP_STATUS_UNAUTHORIZED);
      const wsResp = await unconfigured.dispatch(
        new Request(`${TEST_ORIGIN}${RELAY_ROUTE_WS}`, {
          method: HTTP_METHOD_GET,
          headers: {
            [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${TEST_SECRET}`,
            [HEADER_UPGRADE]: WEBSOCKET_UPGRADE_VALUE,
          },
        }),
      );
      expect(wsResp.status).toBe(HTTP_STATUS_UNAUTHORIZED);
    }
  });

  it("enforces Bearer auth (401) and WebSocket upgrade header (426) on /ws", async () => {
    const harness = createRelayHarness();

    const badAuthWithUpgrade = await harness.dispatch(
      new Request(`${TEST_ORIGIN}${RELAY_ROUTE_WS}`, {
        method: HTTP_METHOD_GET,
        headers: {
          [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${TEST_WRONG_SECRET}`,
          [HEADER_UPGRADE]: WEBSOCKET_UPGRADE_VALUE,
        },
      }),
    );
    expect(badAuthWithUpgrade.status).toBe(HTTP_STATUS_UNAUTHORIZED);
    assertSecurityHeaders(badAuthWithUpgrade);

    const badAuthWithoutUpgrade = await harness.dispatch(
      new Request(`${TEST_ORIGIN}${RELAY_ROUTE_WS}`, {
        method: HTTP_METHOD_GET,
      }),
    );
    expect(badAuthWithoutUpgrade.status).toBe(HTTP_STATUS_UNAUTHORIZED);
    assertSecurityHeaders(badAuthWithoutUpgrade);

    const missingUpgrade = await harness.dispatch(
      new Request(`${TEST_ORIGIN}${RELAY_ROUTE_WS}`, {
        method: HTTP_METHOD_GET,
        headers: {
          [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${TEST_SECRET}`,
        },
      }),
    );
    expect(missingUpgrade.status).toBe(HTTP_STATUS_UPGRADE_REQUIRED);
    assertSecurityHeaders(missingUpgrade);

    const connected = await harness.connectCli();
    expect(connected.response.status).toBe(HTTP_STATUS_SWITCHING_PROTOCOLS);
    assertSecurityHeaders(connected.response);
  });
});
