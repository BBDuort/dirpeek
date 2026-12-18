import {
  CORS_ALLOW_ORIGIN_ALL,
  HEADER_ACCESS_CONTROL_ALLOW_ORIGIN,
  HEADER_CONTENT_TYPE,
  HTTP_STATUS_ACCEPTED,
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_GATEWAY_TIMEOUT,
  HTTP_STATUS_OK,
  HTTP_STATUS_PAYLOAD_TOO_LARGE,
  HTTP_STATUS_SERVICE_UNAVAILABLE,
  HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
  INTERNAL_ERROR,
  INVALID_REQUEST,
  JSON_RPC_VERSION,
  MAX_RELAY_PAYLOAD_BYTES,
  MCP_METHOD_INITIALIZED_NOTIFICATION,
  MCP_METHOD_PING,
  MCP_METHOD_TOOLS_LIST,
  PARSE_ERROR,
  RELAY_ENVELOPE_ERROR,
  RELAY_ENVELOPE_MCP_REQUEST,
  RELAY_ENVELOPE_MCP_RESPONSE,
  RELAY_REQUEST_TIMEOUT_MS,
  RELAY_TIMEOUT,
  WORKSPACE_OFFLINE,
  type JsonRpcErrorResponse,
  type JsonRpcSuccessResponse,
  type RelayErrorEnvelope,
  type RelayRequestEnvelope,
  type RelayResponseEnvelope,
} from "@dirpeek/shared";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { HEADER_CONTENT_LENGTH, ONE, ZERO } from "../src/constants.js";
import { assertSecurityHeaders, createRelayHarness } from "./helpers.js";

const EMPTY_BODY = "";
const EXTRA_BYTES = 16;
const CHUNK_SIZE_BYTES = 65536;
const ASCII_CHAR_CODE_A = 65;
const EXPECTED_TWO_FRAMES = 2;
const FIRST_RPC_ID = "rpc-1";
const SECOND_RPC_ID = "rpc-2";
const INVALID_JSON_BODY = "{ not valid json";
const CUSTOM_CLI_ERROR_MESSAGE = "Local dispatcher failure";

afterEach(() => {
  vi.useRealTimers();
});

function createChunkedStream(
  totalBytes: number,
  chunkSize: number,
): ReadableStream<Uint8Array> {
  let remaining = totalBytes;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (remaining <= ZERO) {
        controller.close();
        return;
      }
      const nextSize = Math.min(remaining, chunkSize);
      remaining -= nextSize;
      controller.enqueue(new Uint8Array(nextSize).fill(ASCII_CHAR_CODE_A));
    },
  });
}

describe("Streamable HTTP MCP bridge", () => {
  it("rejects UTF-8 envelope overflow before sending or scheduling a timeout", async () => {
    vi.useFakeTimers();
    const harness = createRelayHarness();
    const { serverSocket } = await harness.connectCli();
    const request = {
      jsonrpc: JSON_RPC_VERSION,
      id: FIRST_RPC_ID,
      method: MCP_METHOD_PING,
      params: { padding: "é".repeat(CHUNK_SIZE_BYTES) },
    };
    const encoder = new TextEncoder();
    const remaining = MAX_RELAY_PAYLOAD_BYTES - encoder.encode(JSON.stringify(request)).byteLength;
    request.params.padding += "x".repeat(remaining);
    expect(encoder.encode(JSON.stringify(request)).byteLength).toBe(MAX_RELAY_PAYLOAD_BYTES);
    const response = await harness.sendMcp(request);
    expect(response.status).toBe(HTTP_STATUS_PAYLOAD_TOO_LARGE);
    expect(await response.json()).toMatchObject({ id: FIRST_RPC_ID, error: { code: INVALID_REQUEST } });
    expect(serverSocket.sentMessages).toEqual([]);
    expect(vi.getTimerCount()).toBe(ZERO);
  });

  it("forwards requests and correlates out-of-order concurrent responses with 200", async () => {
    const harness = createRelayHarness();
    const { serverSocket } = await harness.connectCli();
    const durableObject = harness.getDurableObject();

    const firstPromise = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: FIRST_RPC_ID,
      method: MCP_METHOD_PING,
    });
    const secondPromise = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: SECOND_RPC_ID,
      method: MCP_METHOD_TOOLS_LIST,
    });

    await vi.waitFor(() => {
      expect(serverSocket.sentMessages).toHaveLength(EXPECTED_TWO_FRAMES);
    });

    const envelopes = serverSocket.sentMessages.map(
      (message) => JSON.parse(String(message)) as RelayRequestEnvelope,
    );
    const firstEnvelope = envelopes.find(({ payload }) => payload.id === FIRST_RPC_ID);
    const secondEnvelope = envelopes.find(({ payload }) => payload.id === SECOND_RPC_ID);

    assert.isDefined(firstEnvelope, FIRST_RPC_ID);
    assert.isDefined(secondEnvelope, SECOND_RPC_ID);
    expect(firstEnvelope.type).toBe(RELAY_ENVELOPE_MCP_REQUEST);
    expect(secondEnvelope.type).toBe(RELAY_ENVELOPE_MCP_REQUEST);
    expect(firstEnvelope.requestId).not.toBe(secondEnvelope.requestId);

    const secondReply: RelayResponseEnvelope = {
      type: RELAY_ENVELOPE_MCP_RESPONSE,
      requestId: secondEnvelope.requestId,
      payload: {
        jsonrpc: JSON_RPC_VERSION,
        id: SECOND_RPC_ID,
        result: { tools: [] },
      },
    };
    const firstReply: RelayResponseEnvelope = {
      type: RELAY_ENVELOPE_MCP_RESPONSE,
      requestId: firstEnvelope.requestId,
      payload: {
        jsonrpc: JSON_RPC_VERSION,
        id: FIRST_RPC_ID,
        result: { pong: true },
      },
    };

    await durableObject.webSocketMessage(
      serverSocket as unknown as WebSocket,
      JSON.stringify(secondReply),
    );
    await durableObject.webSocketMessage(
      serverSocket as unknown as WebSocket,
      JSON.stringify(firstReply),
    );

    const [firstHttp, secondHttp] = await Promise.all([
      firstPromise,
      secondPromise,
    ]);

    expect(firstHttp.status).toBe(HTTP_STATUS_OK);
    assertSecurityHeaders(firstHttp);
    expect(firstHttp.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBe(
      CORS_ALLOW_ORIGIN_ALL,
    );
    const firstBody = (await firstHttp.json()) as JsonRpcSuccessResponse;
    expect(firstBody).toEqual({
      jsonrpc: JSON_RPC_VERSION,
      id: FIRST_RPC_ID,
      result: { pong: true },
    });

    expect(secondHttp.status).toBe(HTTP_STATUS_OK);
    assertSecurityHeaders(secondHttp);
    const secondBody = (await secondHttp.json()) as JsonRpcSuccessResponse;
    expect(secondBody).toEqual({
      jsonrpc: JSON_RPC_VERSION,
      id: SECOND_RPC_ID,
      result: { tools: [] },
    });
  });

  it("forwards JSON-RPC notifications and immediately returns 202 with an empty body", async () => {
    const harness = createRelayHarness();
    const { serverSocket } = await harness.connectCli();

    const response = await harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      method: MCP_METHOD_INITIALIZED_NOTIFICATION,
    });

    expect(response.status).toBe(HTTP_STATUS_ACCEPTED);
    expect(await response.text()).toBe(EMPTY_BODY);
    assertSecurityHeaders(response);
    expect(response.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBe(
      CORS_ALLOW_ORIGIN_ALL,
    );

    expect(serverSocket.sentMessages).toHaveLength(ONE);
    const forwarded = JSON.parse(
      String(serverSocket.sentMessages[ZERO]),
    ) as RelayRequestEnvelope;
    expect(forwarded.type).toBe(RELAY_ENVELOPE_MCP_REQUEST);
    expect(forwarded.payload.method).toBe(MCP_METHOD_INITIALIZED_NOTIFICATION);
    expect(forwarded.payload.id).toBeUndefined();
  });

  it("returns 400 PARSE_ERROR on malformed JSON and 400 INVALID_REQUEST on bad envelope shapes", async () => {
    const harness = createRelayHarness();

    const malformedResp = await harness.sendMcp(null, {
      rawBody: INVALID_JSON_BODY,
    });
    expect(malformedResp.status).toBe(HTTP_STATUS_BAD_REQUEST);
    assertSecurityHeaders(malformedResp);
    const malformedBody = (await malformedResp.json()) as JsonRpcErrorResponse;
    expect(malformedBody.error.code).toBe(PARSE_ERROR);
    expect(malformedBody.id).toBeNull();

    const invalidCases: Array<{
      readonly payload: unknown;
      readonly expectedId: string | number | null;
    }> = [
      { payload: [], expectedId: null },
      {
        payload: { jsonrpc: "1.0", id: FIRST_RPC_ID, method: MCP_METHOD_PING },
        expectedId: FIRST_RPC_ID,
      },
      {
        payload: { jsonrpc: JSON_RPC_VERSION, id: ONE, method: EMPTY_BODY },
        expectedId: ONE,
      },
      {
        payload: {
          jsonrpc: JSON_RPC_VERSION,
          id: { nested: true },
          method: MCP_METHOD_PING,
        },
        expectedId: null,
      },
      {
        payload: {
          jsonrpc: JSON_RPC_VERSION,
          id: FIRST_RPC_ID,
          method: MCP_METHOD_PING,
          params: ["not-an-object"],
        },
        expectedId: FIRST_RPC_ID,
      },
    ];

    for (const invalidCase of invalidCases) {
      const resp = await harness.sendMcp(invalidCase.payload);
      expect(resp.status).toBe(HTTP_STATUS_BAD_REQUEST);
      assertSecurityHeaders(resp);
      const body = (await resp.json()) as JsonRpcErrorResponse;
      expect(body.error.code).toBe(INVALID_REQUEST);
      expect(body.id).toBe(invalidCase.expectedId);
    }

    expect(harness.forwardedRequests).toHaveLength(ZERO);
  });

  it("enforces MAX_RELAY_PAYLOAD_BYTES via both Content-Length and streamed byte count", async () => {
    const harness = createRelayHarness();

    const declaredOversized = await harness.sendMcp(
      { jsonrpc: JSON_RPC_VERSION, id: ONE, method: MCP_METHOD_PING },
      {
        headers: {
          [HEADER_CONTENT_LENGTH]: String(MAX_RELAY_PAYLOAD_BYTES + ONE),
        },
      },
    );
    expect(declaredOversized.status).toBe(HTTP_STATUS_PAYLOAD_TOO_LARGE);
    assertSecurityHeaders(declaredOversized);

    const streamedOversized = await harness.sendMcp(null, {
      rawBody: createChunkedStream(
        MAX_RELAY_PAYLOAD_BYTES + EXTRA_BYTES,
        CHUNK_SIZE_BYTES,
      ),
    });
    expect(streamedOversized.status).toBe(HTTP_STATUS_PAYLOAD_TOO_LARGE);
    assertSecurityHeaders(streamedOversized);

    const prefix = `{"jsonrpc":"${JSON_RPC_VERSION}","id":1,"method":"${MCP_METHOD_PING}","params":{"pad":"`;
    const suffix = `"}}`;
    const exactPaddingLength =
      MAX_RELAY_PAYLOAD_BYTES - prefix.length - suffix.length;
    const exactBoundaryBody = `${prefix}${"a".repeat(exactPaddingLength)}${suffix}`;
    expect(new TextEncoder().encode(exactBoundaryBody).byteLength).toBe(
      MAX_RELAY_PAYLOAD_BYTES,
    );

    const exactBoundaryResp = await harness.sendMcp(null, {
      rawBody: exactBoundaryBody,
    });
    expect(exactBoundaryResp.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
  });

  it("returns 503 WORKSPACE_OFFLINE immediately when no CLI is connected", async () => {
    const harness = createRelayHarness();

    const reqResp = await harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: FIRST_RPC_ID,
      method: MCP_METHOD_PING,
    });
    expect(reqResp.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
    assertSecurityHeaders(reqResp);
    const reqBody = (await reqResp.json()) as JsonRpcErrorResponse;
    expect(reqBody.id).toBe(FIRST_RPC_ID);
    expect(reqBody.error.code).toBe(WORKSPACE_OFFLINE);

    const notifResp = await harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      method: MCP_METHOD_INITIALIZED_NOTIFICATION,
    });
    expect(notifResp.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
    const notifBody = (await notifResp.json()) as JsonRpcErrorResponse;
    expect(notifBody.id).toBeNull();
    expect(notifBody.error.code).toBe(WORKSPACE_OFFLINE);
  });

  it("returns 504 RELAY_TIMEOUT after RELAY_REQUEST_TIMEOUT_MS and cleans up timers", async () => {
    vi.useFakeTimers();
    const harness = createRelayHarness();
    const { serverSocket } = await harness.connectCli();
    const durableObject = harness.getDurableObject();

    const responsePromise = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: FIRST_RPC_ID,
      method: MCP_METHOD_PING,
    });

    await vi.waitFor(() => {
      expect(serverSocket.sentMessages).toHaveLength(ONE);
    });
    expect(vi.getTimerCount()).toBe(ONE);

    await vi.advanceTimersByTimeAsync(RELAY_REQUEST_TIMEOUT_MS);

    const response = await responsePromise;
    expect(response.status).toBe(HTTP_STATUS_GATEWAY_TIMEOUT);
    assertSecurityHeaders(response);
    const body = (await response.json()) as JsonRpcErrorResponse;
    expect(body.id).toBe(FIRST_RPC_ID);
    expect(body.error.code).toBe(RELAY_TIMEOUT);
    expect(vi.getTimerCount()).toBe(ZERO);

    const sentEnvelope = JSON.parse(
      String(serverSocket.sentMessages[ZERO]),
    ) as RelayRequestEnvelope;
    const lateReply: RelayResponseEnvelope = {
      type: RELAY_ENVELOPE_MCP_RESPONSE,
      requestId: sentEnvelope.requestId,
      payload: {
        jsonrpc: JSON_RPC_VERSION,
        id: FIRST_RPC_ID,
        result: {},
      },
    };
    await expect(
      durableObject.webSocketMessage(
        serverSocket as unknown as WebSocket,
        JSON.stringify(lateReply),
      ),
    ).resolves.toBeUndefined();
  });

  it("handles RelayErrorEnvelope cleanly for in-flight requests and clears timers", async () => {
    vi.useFakeTimers();
    const harness = createRelayHarness();
    const { serverSocket } = await harness.connectCli();
    const durableObject = harness.getDurableObject();

    const responsePromise = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: FIRST_RPC_ID,
      method: MCP_METHOD_TOOLS_LIST,
    });

    await vi.waitFor(() => {
      expect(serverSocket.sentMessages).toHaveLength(ONE);
    });

    const sentEnvelope = JSON.parse(
      String(serverSocket.sentMessages[ZERO]),
    ) as RelayRequestEnvelope;
    const errorEnvelope: RelayErrorEnvelope = {
      type: RELAY_ENVELOPE_ERROR,
      requestId: sentEnvelope.requestId,
      code: INTERNAL_ERROR,
      message: CUSTOM_CLI_ERROR_MESSAGE,
    };

    await durableObject.webSocketMessage(
      serverSocket as unknown as WebSocket,
      JSON.stringify(errorEnvelope),
    );

    const response = await responsePromise;
    expect(response.status).toBe(HTTP_STATUS_OK);
    assertSecurityHeaders(response);
    const body = (await response.json()) as JsonRpcErrorResponse;
    expect(body).toEqual({
      jsonrpc: JSON_RPC_VERSION,
      id: FIRST_RPC_ID,
      error: {
        code: INTERNAL_ERROR,
        message: CUSTOM_CLI_ERROR_MESSAGE,
      },
    });
    expect(vi.getTimerCount()).toBe(ZERO);
  });

  it("returns 415 Unsupported Media Type on non-JSON Content-Type headers", async () => {
    const harness = createRelayHarness();

    const plainTextResp = await harness.sendMcp(
      { jsonrpc: JSON_RPC_VERSION, id: FIRST_RPC_ID, method: MCP_METHOD_PING },
      { headers: { [HEADER_CONTENT_TYPE]: "text/plain" } },
    );
    expect(plainTextResp.status).toBe(HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE);
    assertSecurityHeaders(plainTextResp);
    expect(plainTextResp.headers.get(HEADER_ACCESS_CONTROL_ALLOW_ORIGIN)).toBe(
      CORS_ALLOW_ORIGIN_ALL,
    );
    const plainBody = (await plainTextResp.json()) as JsonRpcErrorResponse;
    expect(plainBody.error.code).toBe(INVALID_REQUEST);

    const emptyTypeResp = await harness.sendMcp(
      { jsonrpc: JSON_RPC_VERSION, id: FIRST_RPC_ID, method: MCP_METHOD_PING },
      { headers: { [HEADER_CONTENT_TYPE]: "" } },
    );
    expect(emptyTypeResp.status).toBe(HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE);
    assertSecurityHeaders(emptyTypeResp);
    expect(harness.forwardedRequests).toHaveLength(ZERO);
  });
});
