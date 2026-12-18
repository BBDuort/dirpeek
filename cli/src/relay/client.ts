import { createHash, randomUUID } from "node:crypto";
import type { ClientRequest, IncomingMessage } from "node:http";
import {
  HEADER_DIRPEEK_ASSIGNED_WORKSPACE,
  HEADER_DIRPEEK_RECONNECT,
  HEADER_DIRPEEK_SESSION_ID,
  HEADER_DIRPEEK_WORKSPACE,
  HEADER_DIRPEEK_WORKSPACE_EXPLICIT,
  HEADER_DIRPEEK_WORKSPACE_KEY,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_UNAUTHORIZED,
  INTERNAL_ERROR,
  INVALID_REQUEST,
  MAX_RELAY_FRAME_BYTES,
  PARSE_ERROR,
  RELAY_ENVELOPE_ERROR,
  RELAY_ENVELOPE_MCP_REQUEST,
  RELAY_ENVELOPE_MCP_RESPONSE,
  RELAY_ENVELOPE_PING,
  RELAY_ENVELOPE_PONG,
  RELAY_WS_HANDSHAKE_TIMEOUT_MS,
  RELAY_WS_HEARTBEAT_INTERVAL_MS,
  RELAY_WS_PING_MESSAGE,
  RELAY_WS_PONG_MESSAGE,
  RELAY_WS_PONG_TIMEOUT_MS,
  RELAY_WS_RECONNECT_HEADER_VALUE,
  RELAY_WS_WORKSPACE_EXPLICIT_HEADER_VALUE,
  validateWorkspaceName,
  WS_CLOSE_NORMAL,
  WS_CLOSE_REASON_SHUTDOWN,
  WS_CLOSE_REPLACED_BY_NEW_SESSION,
  WS_CLOSE_WORKSPACE_NAME_CONFLICT,
  type RelayClientToServerEnvelope,
  type RelayErrorEnvelope,
  type RelayPongEnvelope,
  type RelayRequestEnvelope,
  type RelayResponseEnvelope,
} from "@dirpeek/shared";
import WebSocket, { type RawData } from "ws";
import { ONE, UTF8_ENCODING, ZERO } from "../constants.js";
import { classifyResponseAuditStatus, createAuditEvent } from "./audit.js";
import { computeReconnectDelayMs } from "./backoff.js";
import {
  ERROR_MESSAGE_AUTH_FAILED,
  ERROR_MESSAGE_FRAME_TOO_LARGE,
  ERROR_MESSAGE_INVALID_FRAME,
  ERROR_MESSAGE_LOCAL_DISPATCH_FAILED,
  ERROR_MESSAGE_RELAY_NOT_FOUND,
  ERROR_MESSAGE_RESPONSE_TOO_LARGE,
  ERROR_MESSAGE_UNEXPECTED_RESPONSE_PREFIX,
  RELAY_CLOSE_TIMEOUT_MS,
  RELAY_WS_CONFIRMATION_TIMEOUT_MS,
  RELAY_WS_MAX_BUFFER_MULTIPLIER,
} from "./constants.js";
import {
  decodeBoundedRawData,
  encodeBoundedRelayEnvelope,
  parseServerRelayEnvelope,
} from "./envelopes.js";
import type {
  RelayClient,
  RelayClientOptions,
  RelayClientState,
} from "./types.js";
import { buildRelayAuthHeaders, buildRelayWebSocketUrl } from "./url.js";

function toError(value: unknown): Error {
  if (value instanceof Error) {
    return value;
  }
  return new Error(String(value));
}

function isTerminalState(current: RelayClientState): boolean {
  return (
    current === "stopped" ||
    current === "replaced" ||
    current === "workspace_conflict" ||
    current === "auth_failed" ||
    current === "relay_not_found"
  );
}

function terminateSocketSafely(socket: WebSocket): void {
  try {
    socket.terminate();
  } catch {
    return;
  }
}

export function createRelayClient(options: RelayClientOptions): RelayClient {
  const wsUrl = buildRelayWebSocketUrl(options.relayUrl);
  const authHeaders = buildRelayAuthHeaders(options.secret);
  const workspaceKey = createHash("sha256").update(options.dispatcher.canonicalRoot).digest("hex");
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs ?? RELAY_WS_HEARTBEAT_INTERVAL_MS;
  const pongTimeoutMs = Math.min(
    options.pongTimeoutMs ?? RELAY_WS_PONG_TIMEOUT_MS,
    heartbeatIntervalMs,
  );
  const handshakeTimeoutMs =
    options.handshakeTimeoutMs ?? RELAY_WS_HANDSHAKE_TIMEOUT_MS;
  const confirmationTimeoutMs =
    options.confirmationTimeoutMs ?? RELAY_WS_CONFIRMATION_TIMEOUT_MS;
  const maxPayloadBytes = options.maxPayloadBytes ?? MAX_RELAY_FRAME_BYTES;
  const closeTimeoutMs = options.closeTimeoutMs ?? RELAY_CLOSE_TIMEOUT_MS;
  const maxInboundBufferBytes =
    maxPayloadBytes * RELAY_WS_MAX_BUFFER_MULTIPLIER;

  let state: RelayClientState = "idle";
  let activeSocket: WebSocket | null = null;
  let confirmationTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let pongTimer: ReturnType<typeof setTimeout> | null = null;
  let awaitingPong = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = ZERO;
  let sessionId = options.sessionId ?? randomUUID();
  let hasConnectedOnce = false;
  let workspaceName = options.dispatcher.workspaceName;

  function setState(nextState: RelayClientState): void {
    if (state === nextState) {
      return;
    }
    state = nextState;
    options.onStateChange?.(nextState);
  }

  function clearConfirmationTimer(): void {
    if (confirmationTimer !== null) {
      clearTimeout(confirmationTimer);
      confirmationTimer = null;
    }
  }

  function clearPongTimer(): void {
    if (pongTimer !== null) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }
    awaitingPong = false;
  }

  function clearHeartbeatTimer(): void {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    clearPongTimer();
  }

  function clearSocketTimers(): void {
    clearConfirmationTimer();
    clearHeartbeatTimer();
  }

  function clearReconnectTimer(): void {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function startHeartbeatTimer(socket: WebSocket): void {
    clearHeartbeatTimer();
    heartbeatTimer = setInterval(() => {
      if (activeSocket !== socket || socket.readyState !== WebSocket.OPEN) {
        return;
      }
      if (awaitingPong) {
        clearHeartbeatTimer();
        terminateSocketSafely(socket);
        return;
      }
      awaitingPong = true;
      try {
        socket.send(RELAY_WS_PING_MESSAGE);
      } catch (error) {
        awaitingPong = false;
        options.onError?.(toError(error));
        return;
      }
      pongTimer = setTimeout(() => {
        pongTimer = null;
        if (
          activeSocket !== socket ||
          !awaitingPong ||
          isTerminalState(state)
        ) {
          return;
        }
        clearHeartbeatTimer();
        terminateSocketSafely(socket);
      }, pongTimeoutMs);
    }, heartbeatIntervalMs);
  }

  function sendTextFrame(socket: WebSocket, text: string): boolean {
    if (activeSocket !== socket || socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      socket.send(text);
      return true;
    } catch (error) {
      options.onError?.(toError(error));
      return false;
    }
  }

  function sendBoundedEnvelope(
    socket: WebSocket,
    envelope: RelayClientToServerEnvelope,
  ): { readonly sent: boolean; readonly byteLength: number } {
    const encoded = encodeBoundedRelayEnvelope(envelope, maxPayloadBytes);
    if (!encoded.ok) {
      return { sent: false, byteLength: encoded.byteLength };
    }
    return {
      sent: sendTextFrame(socket, encoded.text),
      byteLength: encoded.byteLength,
    };
  }

  function sendRelayError(
    socket: WebSocket,
    code: number,
    message: string,
    requestId?: string,
  ): number {
    const errorEnvelope: RelayErrorEnvelope = {
      type: RELAY_ENVELOPE_ERROR,
      ...(requestId !== undefined ? { requestId } : {}),
      code,
      message,
    };
    const result = sendBoundedEnvelope(socket, errorEnvelope);
    return result.sent ? result.byteLength : ZERO;
  }

  async function handleMcpRequestEnvelope(
    socket: WebSocket,
    envelope: RelayRequestEnvelope,
  ): Promise<void> {
    const startedAtMs = Date.now();
    const isNotification = envelope.payload.id === undefined;

    try {
      const response = await options.dispatcher.dispatch(envelope.payload);
      const durationMs = Date.now() - startedAtMs;

      if (response === null) {
        options.onAuditEvent?.(
          createAuditEvent({
            requestId: envelope.requestId,
            request: envelope.payload,
            responseBytes: ZERO,
            durationMs,
            status: "ok",
            isNotification: true,
          }),
        );
        return;
      }

      const responseEnvelope: RelayResponseEnvelope = {
        type: RELAY_ENVELOPE_MCP_RESPONSE,
        requestId: envelope.requestId,
        payload: response,
      };
      const encoded = encodeBoundedRelayEnvelope(
        responseEnvelope,
        maxPayloadBytes,
      );

      if (!encoded.ok) {
        const errorBytes = sendRelayError(
          socket,
          INTERNAL_ERROR,
          ERROR_MESSAGE_RESPONSE_TOO_LARGE,
          envelope.requestId,
        );
        options.onAuditEvent?.(
          createAuditEvent({
            requestId: envelope.requestId,
            request: envelope.payload,
            responseBytes: errorBytes,
            durationMs,
            status: "error",
            errorCode: INTERNAL_ERROR,
            isNotification,
          }),
        );
        return;
      }

      const sent = sendTextFrame(socket, encoded.text);
      const classification = classifyResponseAuditStatus(response);
      options.onAuditEvent?.(
        createAuditEvent({
          requestId: envelope.requestId,
          request: envelope.payload,
          responseBytes: sent ? encoded.byteLength : ZERO,
          durationMs,
          status: classification.status,
          ...(classification.errorCode !== undefined
            ? { errorCode: classification.errorCode }
            : {}),
          isNotification,
        }),
      );
    } catch (error) {
      const durationMs = Date.now() - startedAtMs;
      options.onError?.(toError(error));
      const errorBytes = isNotification
        ? ZERO
        : sendRelayError(
            socket,
            INTERNAL_ERROR,
            ERROR_MESSAGE_LOCAL_DISPATCH_FAILED,
            envelope.requestId,
          );
      options.onAuditEvent?.(
        createAuditEvent({
          requestId: envelope.requestId,
          request: envelope.payload,
          responseBytes: errorBytes,
          durationMs,
          status: "error",
          errorCode: INTERNAL_ERROR,
          isNotification,
        }),
      );
    }
  }

  function handleMessage(socket: WebSocket, rawData: RawData): void {
    if (activeSocket !== socket || isTerminalState(state)) {
      return;
    }

    const decoded = decodeBoundedRawData(rawData, maxPayloadBytes);
    if (decoded.status === "too_large") {
      sendRelayError(socket, INVALID_REQUEST, ERROR_MESSAGE_FRAME_TOO_LARGE);
      options.onError?.(new Error(ERROR_MESSAGE_FRAME_TOO_LARGE));
      return;
    }
    if (decoded.status === "invalid_utf8") {
      sendRelayError(socket, PARSE_ERROR, ERROR_MESSAGE_INVALID_FRAME);
      options.onError?.(new Error(ERROR_MESSAGE_INVALID_FRAME));
      return;
    }

    if (decoded.text === RELAY_WS_PONG_MESSAGE) {
      clearPongTimer();
      return;
    }
    if (decoded.text === RELAY_WS_PING_MESSAGE) {
      sendTextFrame(socket, RELAY_WS_PONG_MESSAGE);
      return;
    }

    const envelope = parseServerRelayEnvelope(decoded.text);
    if (envelope === null) {
      sendRelayError(socket, INVALID_REQUEST, ERROR_MESSAGE_INVALID_FRAME);
      options.onError?.(new Error(ERROR_MESSAGE_INVALID_FRAME));
      return;
    }

    switch (envelope.type) {
      case RELAY_ENVELOPE_MCP_REQUEST: {
        void handleMcpRequestEnvelope(socket, envelope);
        return;
      }

      case RELAY_ENVELOPE_PING: {
        const pongEnvelope: RelayPongEnvelope = {
          type: RELAY_ENVELOPE_PONG,
          ...(envelope.timestamp !== undefined
            ? { timestamp: envelope.timestamp }
            : {}),
        };
        sendBoundedEnvelope(socket, pongEnvelope);
        return;
      }

      case RELAY_ENVELOPE_PONG: {
        clearPongTimer();
        return;
      }

      case RELAY_ENVELOPE_ERROR: {
        options.onError?.(
          new Error(`Relay error (${envelope.code}): ${envelope.message}`),
        );
        return;
      }
    }
  }

  function scheduleReconnect(): void {
    if (isTerminalState(state)) {
      return;
    }
    clearReconnectTimer();
    const delayMs = computeReconnectDelayMs(reconnectAttempt, options.backoff);
    reconnectAttempt += ONE;
    const attempt = reconnectAttempt;
    setState("reconnecting");
    options.onReconnectScheduled?.({ attempt, delayMs });

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (state !== "reconnecting") {
        return;
      }
      openSocket();
    }, delayMs);
  }

  function openSocket(): void {
    clearReconnectTimer();
    clearSocketTimers();
    setState("connecting");

    const requestHeaders: Record<string, string> = {
      ...authHeaders,
      [HEADER_DIRPEEK_SESSION_ID]: sessionId,
      [HEADER_DIRPEEK_WORKSPACE]: workspaceName,
      [HEADER_DIRPEEK_WORKSPACE_KEY]: workspaceKey,
      ...(options.workspaceExplicit
        ? { [HEADER_DIRPEEK_WORKSPACE_EXPLICIT]: RELAY_WS_WORKSPACE_EXPLICIT_HEADER_VALUE }
        : {}),
      ...(hasConnectedOnce
        ? { [HEADER_DIRPEEK_RECONNECT]: RELAY_WS_RECONNECT_HEADER_VALUE }
        : {}),
    };

    const socket = new WebSocket(wsUrl, {
      headers: requestHeaders,
      maxPayload: maxInboundBufferBytes,
      handshakeTimeout: handshakeTimeoutMs,
    });
    activeSocket = socket;

    let assignedName: string | undefined;
    socket.on("upgrade", (response: IncomingMessage) => {
      const value = response.headers[HEADER_DIRPEEK_ASSIGNED_WORKSPACE.toLowerCase()];
      if (validateWorkspaceName(value)) {
        assignedName = value;
      }
    });

    function confirmConnection(): void {
      if (activeSocket !== socket || state !== "connecting" || socket.readyState !== WebSocket.OPEN) {
        return;
      }
      clearConfirmationTimer();
      workspaceName = assignedName ?? workspaceName;
      hasConnectedOnce = true;
      reconnectAttempt = ZERO;
      setState("connected");
      options.onConnected?.(workspaceName);
    }

    socket.on("open", () => {
      if (activeSocket !== socket || isTerminalState(state)) {
        socket.close(WS_CLOSE_NORMAL, WS_CLOSE_REASON_SHUTDOWN);
        return;
      }
      startHeartbeatTimer(socket);
      if (assignedName !== undefined) {
        confirmConnection();
      } else {
        socket.once("pong", confirmConnection);
        confirmationTimer = setTimeout(() => {
          if (activeSocket === socket && state === "connecting") {
            confirmationTimer = null;
            terminateSocketSafely(socket);
          }
        }, confirmationTimeoutMs);
        socket.ping();
      }
    });

    socket.on(
      "unexpected-response",
      (request: ClientRequest, response: IncomingMessage) => {
        response.resume();
        request.destroy();

        if (activeSocket !== socket || isTerminalState(state)) {
          terminateSocketSafely(socket);
          return;
        }

        activeSocket = null;
        clearSocketTimers();
        const statusCode = response.statusCode ?? ZERO;

        if (statusCode === HTTP_STATUS_UNAUTHORIZED) {
          clearReconnectTimer();
          setState("auth_failed");
          terminateSocketSafely(socket);
          options.onAuthFailed?.({
            statusCode,
            message: ERROR_MESSAGE_AUTH_FAILED,
          });
          return;
        }

        if (statusCode === HTTP_STATUS_NOT_FOUND) {
          clearReconnectTimer();
          setState("relay_not_found");
          terminateSocketSafely(socket);
          options.onRelayNotFound?.({
            statusCode,
            message: ERROR_MESSAGE_RELAY_NOT_FOUND,
          });
          return;
        }

        terminateSocketSafely(socket);
        options.onError?.(
          new Error(`${ERROR_MESSAGE_UNEXPECTED_RESPONSE_PREFIX}${statusCode}`),
        );
        scheduleReconnect();
      },
    );

    socket.on("message", (data: RawData) => {
      handleMessage(socket, data);
    });

    socket.on("error", (error: Error) => {
      if (activeSocket !== socket || isTerminalState(state)) {
        return;
      }
      options.onError?.(error);
    });

    socket.on("close", (code: number, reasonBuffer: Buffer) => {
      if (activeSocket !== socket) {
        return;
      }
      activeSocket = null;
      clearSocketTimers();

      const reason = reasonBuffer.toString(UTF8_ENCODING);
      if (isTerminalState(state)) {
        return;
      }

      if (code === WS_CLOSE_REPLACED_BY_NEW_SESSION) {
        clearReconnectTimer();
        setState("replaced");
        options.onReplaced?.({ code, reason });
        return;
      }

      if (code === WS_CLOSE_WORKSPACE_NAME_CONFLICT) {
        clearReconnectTimer();
        setState("workspace_conflict");
        options.onWorkspaceConflict?.({ code, reason });
        return;
      }

      options.onDisconnected?.({ code, reason });
      scheduleReconnect();
    });
  }

  function start(): void {
    if (
      state === "connecting" ||
      state === "connected" ||
      state === "reconnecting"
    ) {
      return;
    }
    sessionId = options.sessionId ?? randomUUID();
    hasConnectedOnce = false;
    workspaceName = options.dispatcher.workspaceName;
    reconnectAttempt = ZERO;
    openSocket();
  }

  async function stop(): Promise<void> {
    if (state === "stopped") {
      return;
    }
    setState("stopped");
    clearReconnectTimer();
    clearSocketTimers();

    const socket = activeSocket;
    activeSocket = null;
    if (socket === null || socket.readyState === WebSocket.CLOSED) {
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeoutHandle);
        resolve();
      };

      const timeoutHandle = setTimeout(() => {
        try {
          socket.terminate();
        } catch {
          finish();
          return;
        }
        finish();
      }, closeTimeoutMs);

      socket.once("close", finish);

      if (socket.readyState === WebSocket.CONNECTING) {
        socket.terminate();
        return;
      }

      if (socket.readyState === WebSocket.OPEN) {
        try {
          socket.close(WS_CLOSE_NORMAL, WS_CLOSE_REASON_SHUTDOWN);
        } catch {
          socket.terminate();
        }
      }
    });
  }

  return {
    wsUrl,
    getState(): RelayClientState {
      return state;
    },
    start,
    stop,
  };
}
