import {
  HTTP_STATUS_OK,
  HTTP_STATUS_SERVICE_UNAVAILABLE,
  INVALID_REQUEST,
  JSON_RPC_VERSION,
  MAX_RELAY_PAYLOAD_BYTES,
  MCP_METHOD_PING,
  PARSE_ERROR,
  RELAY_ENVELOPE_ERROR,
  RELAY_ENVELOPE_MCP_RESPONSE,
  RELAY_ENVELOPE_PING,
  RELAY_ENVELOPE_PONG,
  RELAY_WS_PING_MESSAGE,
  RELAY_WS_PONG_MESSAGE,
  WORKSPACE_OFFLINE,
  WS_CLOSE_GOING_AWAY,
  WS_CLOSE_REASON_REPLACED,
  WS_CLOSE_REPLACED_BY_NEW_SESSION,
  type JsonRpcErrorResponse,
  type JsonRpcSuccessResponse,
  type RelayErrorEnvelope,
  type RelayPingEnvelope,
  type RelayPongEnvelope,
  type RelayRequestEnvelope,
  type RelayResponseEnvelope,
} from "@dirpeek/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ONE, ZERO } from "../src/constants.js";
import { assertSecurityHeaders, createRelayHarness } from "./helpers.js";

const SAMPLE_TIMESTAMP = 1700000000000;
const REQUEST_ID_A = "req-a";
const REQUEST_ID_B = "req-b";
const EXPECTED_TWO_REQUESTS = 2;
const INVALID_UTF8_BYTES = new Uint8Array([0xff, 0xfe, 0xfd]);
const OVERSIZED_EXTRA_BYTES = 32;
const CLOSE_REASON_DISCONNECTED = "Network drop";
const SESSION_ID_ALPHA = "11111111-1111-4111-8111-111111111111";
const SESSION_ID_BETA = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  vi.useRealTimers();
});

describe("Hibernating Durable Object and hot-swap concurrency", () => {
  it("recovers the active CLI socket via getWebSockets after hibernation", async () => {
    const harness = createRelayHarness();
    const { serverSocket } = await harness.connectCli();

    const hibernatedInstance = harness.simulateHibernation();
    expect(harness.state.autoResponsePair).toEqual({
      request: RELAY_WS_PING_MESSAGE,
      response: RELAY_WS_PONG_MESSAGE,
    });

    const responsePromise = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: REQUEST_ID_A,
      method: MCP_METHOD_PING,
    });

    await vi.waitFor(() => {
      expect(serverSocket.sentMessages).toHaveLength(ONE);
    });

    const forwarded = JSON.parse(
      String(serverSocket.sentMessages[ZERO]),
    ) as RelayRequestEnvelope;
    const reply: RelayResponseEnvelope = {
      type: RELAY_ENVELOPE_MCP_RESPONSE,
      requestId: forwarded.requestId,
      payload: {
        jsonrpc: JSON_RPC_VERSION,
        id: REQUEST_ID_A,
        result: { recovered: true },
      },
    };

    await hibernatedInstance.webSocketMessage(
      serverSocket as unknown as WebSocket,
      JSON.stringify(reply),
    );

    const response = await responsePromise;
    expect(response.status).toBe(HTTP_STATUS_OK);
    assertSecurityHeaders(response);
    const body = (await response.json()) as JsonRpcSuccessResponse;
    expect(body.result).toEqual({ recovered: true });
  });

  it("configures ping/pong auto-response and handles JSON ping/pong frames cleanly", async () => {
    const harness = createRelayHarness();
    const { serverSocket } = await harness.connectCli();
    const durableObject = harness.getDurableObject();

    expect(harness.state.autoResponsePair).toEqual({
      request: RELAY_WS_PING_MESSAGE,
      response: RELAY_WS_PONG_MESSAGE,
    });

    await durableObject.webSocketMessage(
      serverSocket as unknown as WebSocket,
      RELAY_WS_PING_MESSAGE,
    );
    expect(serverSocket.sentMessages[ZERO]).toBe(RELAY_WS_PONG_MESSAGE);

    const pingEnvelope: RelayPingEnvelope = {
      type: RELAY_ENVELOPE_PING,
      timestamp: SAMPLE_TIMESTAMP,
    };
    await durableObject.webSocketMessage(
      serverSocket as unknown as WebSocket,
      JSON.stringify(pingEnvelope),
    );
    const pongReply = JSON.parse(
      String(serverSocket.sentMessages[ONE]),
    ) as RelayPongEnvelope;
    expect(pongReply).toEqual({
      type: RELAY_ENVELOPE_PONG,
      timestamp: SAMPLE_TIMESTAMP,
    });

    const incomingPong: RelayPongEnvelope = {
      type: RELAY_ENVELOPE_PONG,
      timestamp: SAMPLE_TIMESTAMP,
    };
    const countBeforePong = serverSocket.sentMessages.length;
    await durableObject.webSocketMessage(
      serverSocket as unknown as WebSocket,
      JSON.stringify(incomingPong),
    );
    expect(serverSocket.sentMessages).toHaveLength(countBeforePong);
  });

  it("hot-swaps cleanly: closes old socket with 4001, fails orphaned requests immediately, and isolates new session", async () => {
    vi.useFakeTimers();
    const harness = createRelayHarness();
    harness.state.keepClosedSocketsInList = true;

    const firstSession = await harness.connectCli();
    const durableObject = harness.getDurableObject();

    const orphanedPromise = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: REQUEST_ID_A,
      method: MCP_METHOD_PING,
    });

    await vi.waitFor(() => {
      expect(firstSession.serverSocket.sentMessages).toHaveLength(ONE);
    });
    expect(vi.getTimerCount()).toBe(ONE);

    const secondSession = await harness.connectCli();

    expect(firstSession.serverSocket.closeCalls).toEqual([
      {
        code: WS_CLOSE_REPLACED_BY_NEW_SESSION,
        reason: WS_CLOSE_REASON_REPLACED,
      },
    ]);

    const orphanedResponse = await orphanedPromise;
    expect(orphanedResponse.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
    assertSecurityHeaders(orphanedResponse);
    const orphanedBody = (await orphanedResponse.json()) as JsonRpcErrorResponse;
    expect(orphanedBody.id).toBe(REQUEST_ID_A);
    expect(orphanedBody.error.code).toBe(WORKSPACE_OFFLINE);
    expect(vi.getTimerCount()).toBe(ZERO);

    const newRequestPromise = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: REQUEST_ID_B,
      method: MCP_METHOD_PING,
    });

    await vi.waitFor(() => {
      expect(secondSession.serverSocket.sentMessages).toHaveLength(ONE);
    });

    await durableObject.webSocketClose(
      firstSession.serverSocket as unknown as WebSocket,
      WS_CLOSE_REPLACED_BY_NEW_SESSION,
      WS_CLOSE_REASON_REPLACED,
      true,
    );

    const secondEnvelope = JSON.parse(
      String(secondSession.serverSocket.sentMessages[ZERO]),
    ) as RelayRequestEnvelope;
    const staleReplyFromOldSocket: RelayResponseEnvelope = {
      type: RELAY_ENVELOPE_MCP_RESPONSE,
      requestId: secondEnvelope.requestId,
      payload: {
        jsonrpc: JSON_RPC_VERSION,
        id: REQUEST_ID_B,
        result: { spoofed: true },
      },
    };
    await durableObject.webSocketMessage(
      firstSession.serverSocket as unknown as WebSocket,
      JSON.stringify(staleReplyFromOldSocket),
    );
    expect(vi.getTimerCount()).toBe(ONE);

    const validReply: RelayResponseEnvelope = {
      type: RELAY_ENVELOPE_MCP_RESPONSE,
      requestId: secondEnvelope.requestId,
      payload: {
        jsonrpc: JSON_RPC_VERSION,
        id: REQUEST_ID_B,
        result: { active: true },
      },
    };
    await durableObject.webSocketMessage(
      secondSession.serverSocket as unknown as WebSocket,
      JSON.stringify(validReply),
    );

    const newResponse = await newRequestPromise;
    expect(newResponse.status).toBe(HTTP_STATUS_OK);
    const newBody = (await newResponse.json()) as JsonRpcSuccessResponse;
    expect(newBody.result).toEqual({ active: true });
    expect(vi.getTimerCount()).toBe(ZERO);
  });

  it("immediately fails all pending requests and clears timers on sudden webSocketClose and webSocketError", async () => {
    vi.useFakeTimers();
    const harness = createRelayHarness();
    const firstSession = await harness.connectCli();
    const durableObject = harness.getDurableObject();

    const pendingOne = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: REQUEST_ID_A,
      method: MCP_METHOD_PING,
    });
    const pendingTwo = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: REQUEST_ID_B,
      method: MCP_METHOD_PING,
    });

    await vi.waitFor(() => {
      expect(firstSession.serverSocket.sentMessages).toHaveLength(
        EXPECTED_TWO_REQUESTS,
      );
    });
    expect(vi.getTimerCount()).toBe(EXPECTED_TWO_REQUESTS);

    await durableObject.webSocketClose(
      firstSession.serverSocket as unknown as WebSocket,
      WS_CLOSE_GOING_AWAY,
      CLOSE_REASON_DISCONNECTED,
      false,
    );

    const [respOne, respTwo] = await Promise.all([pendingOne, pendingTwo]);
    expect(respOne.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
    expect(respTwo.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
    expect(((await respOne.json()) as JsonRpcErrorResponse).error.code).toBe(
      WORKSPACE_OFFLINE,
    );
    expect(((await respTwo.json()) as JsonRpcErrorResponse).error.code).toBe(
      WORKSPACE_OFFLINE,
    );
    expect(vi.getTimerCount()).toBe(ZERO);

    const secondSession = await harness.connectCli();
    const pendingOnError = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: REQUEST_ID_A,
      method: MCP_METHOD_PING,
    });

    await vi.waitFor(() => {
      expect(secondSession.serverSocket.sentMessages).toHaveLength(ONE);
    });
    expect(vi.getTimerCount()).toBe(ONE);

    await durableObject.webSocketError(
      secondSession.serverSocket as unknown as WebSocket,
      new Error("Socket transport error"),
    );

    const errorResp = await pendingOnError;
    expect(errorResp.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
    expect(((await errorResp.json()) as JsonRpcErrorResponse).error.code).toBe(
      WORKSPACE_OFFLINE,
    );
    expect(vi.getTimerCount()).toBe(ZERO);
  });

  it("guards against malformed and oversized WebSocket frames without crashing the Durable Object", async () => {
    const harness = createRelayHarness();
    const { serverSocket } = await harness.connectCli();
    const durableObject = harness.getDurableObject();
    const ws = serverSocket as unknown as WebSocket;

    await durableObject.webSocketMessage(ws, "{ broken json");
    await durableObject.webSocketMessage(
      ws,
      JSON.stringify({ type: "unknown_type" }),
    );
    await durableObject.webSocketMessage(
      ws,
      INVALID_UTF8_BYTES.buffer.slice(ZERO),
    );
    await durableObject.webSocketMessage(
      ws,
      "x".repeat(MAX_RELAY_PAYLOAD_BYTES + OVERSIZED_EXTRA_BYTES),
    );
    await durableObject.webSocketMessage(
      ws,
      new ArrayBuffer(MAX_RELAY_PAYLOAD_BYTES + OVERSIZED_EXTRA_BYTES),
    );

    const errorEnvelopes = serverSocket.sentMessages.map(
      (msg) => JSON.parse(String(msg)) as RelayErrorEnvelope,
    );
    expect(errorEnvelopes.every((env) => env.type === RELAY_ENVELOPE_ERROR)).toBe(
      true,
    );
    expect(errorEnvelopes.some((env) => env.code === INVALID_REQUEST)).toBe(true);
    expect(errorEnvelopes.some((env) => env.code === PARSE_ERROR)).toBe(true);

    const priorCount = serverSocket.sentMessages.length;
    const responsePromise = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: REQUEST_ID_A,
      method: MCP_METHOD_PING,
    });

    await vi.waitFor(() => {
      expect(serverSocket.sentMessages).toHaveLength(priorCount + ONE);
    });

    const forwarded = JSON.parse(
      String(serverSocket.sentMessages[priorCount]),
    ) as RelayRequestEnvelope;
    const reply: RelayResponseEnvelope = {
      type: RELAY_ENVELOPE_MCP_RESPONSE,
      requestId: forwarded.requestId,
      payload: {
        jsonrpc: JSON_RPC_VERSION,
        id: REQUEST_ID_A,
        result: { healthy: true },
      },
    };
    await durableObject.webSocketMessage(ws, JSON.stringify(reply));

    const response = await responsePromise;
    expect(response.status).toBe(HTTP_STATUS_OK);
    expect(((await response.json()) as JsonRpcSuccessResponse).result).toEqual({
      healthy: true,
    });
  });

  it("rejects stale reconnects with 4001 across hibernation without replacing the newer active CLI session", async () => {
    const harness = createRelayHarness();
    const firstSession = await harness.connectCli({
      sessionId: SESSION_ID_ALPHA,
    });

    const secondSession = await harness.connectCli({
      sessionId: SESSION_ID_BETA,
    });
    expect(firstSession.serverSocket.closeCalls).toEqual([
      {
        code: WS_CLOSE_REPLACED_BY_NEW_SESSION,
        reason: WS_CLOSE_REASON_REPLACED,
      },
    ]);
    expect(secondSession.serverSocket.closeCalls).toEqual([]);

    const hibernated = harness.simulateHibernation();

    const staleReconnect = await harness.connectCli({
      sessionId: SESSION_ID_ALPHA,
      reconnect: true,
    });
    expect(staleReconnect.serverSocket.closeCalls).toEqual([
      {
        code: WS_CLOSE_REPLACED_BY_NEW_SESSION,
        reason: WS_CLOSE_REASON_REPLACED,
      },
    ]);
    expect(secondSession.serverSocket.closeCalls).toEqual([]);

    const mcpPromise = harness.sendMcp({
      jsonrpc: JSON_RPC_VERSION,
      id: REQUEST_ID_A,
      method: MCP_METHOD_PING,
    });
    await vi.waitFor(() => {
      expect(secondSession.serverSocket.sentMessages).toHaveLength(ONE);
    });
    const forwarded = JSON.parse(
      String(secondSession.serverSocket.sentMessages[ZERO]),
    ) as RelayRequestEnvelope;
    const reply: RelayResponseEnvelope = {
      type: RELAY_ENVELOPE_MCP_RESPONSE,
      requestId: forwarded.requestId,
      payload: {
        jsonrpc: JSON_RPC_VERSION,
        id: REQUEST_ID_A,
        result: { owner: SESSION_ID_BETA },
      },
    };
    await hibernated.webSocketMessage(
      secondSession.serverSocket as unknown as WebSocket,
      JSON.stringify(reply),
    );
    const mcpResponse = await mcpPromise;
    expect(mcpResponse.status).toBe(HTTP_STATUS_OK);
    expect(((await mcpResponse.json()) as JsonRpcSuccessResponse).result).toEqual({
      owner: SESSION_ID_BETA,
    });

    const validReconnect = await harness.connectCli({
      sessionId: SESSION_ID_BETA,
      reconnect: true,
    });
    expect(secondSession.serverSocket.closeCalls).toEqual([
      {
        code: WS_CLOSE_REPLACED_BY_NEW_SESSION,
        reason: WS_CLOSE_REASON_REPLACED,
      },
    ]);
    expect(validReconnect.serverSocket.closeCalls).toEqual([]);

    const legacyLatch = await harness.connectCli();
    expect(validReconnect.serverSocket.closeCalls).toEqual([
      {
        code: WS_CLOSE_REPLACED_BY_NEW_SESSION,
        reason: WS_CLOSE_REASON_REPLACED,
      },
    ]);
    expect(legacyLatch.serverSocket.closeCalls).toEqual([]);

    const staleAfterLegacy = await harness.connectCli({
      sessionId: SESSION_ID_BETA,
      reconnect: true,
    });
    expect(staleAfterLegacy.serverSocket.closeCalls).toEqual([
      {
        code: WS_CLOSE_REPLACED_BY_NEW_SESSION,
        reason: WS_CLOSE_REASON_REPLACED,
      },
    ]);
    expect(legacyLatch.serverSocket.closeCalls).toEqual([]);
  });
});
