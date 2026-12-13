import {
  CORS_ALLOW_METHODS_MCP,
  HEADER_DIRPEEK_RECONNECT,
  HEADER_DIRPEEK_SESSION_ID,
  HEADER_UPGRADE,
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_GATEWAY_TIMEOUT,
  HTTP_STATUS_OK,
  HTTP_STATUS_SERVICE_UNAVAILABLE,
  INVALID_REQUEST,
  MAX_RELAY_PAYLOAD_BYTES,
  PARSE_ERROR,
  RELAY_ENVELOPE_ERROR,
  RELAY_ENVELOPE_MCP_REQUEST,
  RELAY_ENVELOPE_MCP_RESPONSE,
  RELAY_ENVELOPE_PING,
  RELAY_ENVELOPE_PONG,
  RELAY_REQUEST_TIMEOUT_MS,
  RELAY_ROUTE_MCP,
  RELAY_ROUTE_WS,
  RELAY_SECURITY_HEADERS,
  RELAY_TIMEOUT,
  RELAY_WS_MAX_SESSION_ID_LENGTH,
  RELAY_WS_PING_MESSAGE,
  RELAY_WS_PONG_MESSAGE,
  RELAY_WS_RECONNECT_HEADER_VALUE,
  RELAY_WS_TAG_CLI,
  WEBSOCKET_UPGRADE_VALUE,
  WORKSPACE_OFFLINE,
  WS_CLOSE_INTERNAL_ERROR,
  WS_CLOSE_REASON_REPLACED,
  WS_CLOSE_REPLACED_BY_NEW_SESSION,
  type JsonRpcId,
  type RelayErrorEnvelope,
  type RelayPongEnvelope,
  type RelayRequestEnvelope,
} from "@dirpeek/shared";
import {
  ALLOW_HEADER_WS,
  ERROR_MESSAGE_FRAME_TOO_LARGE,
  ERROR_MESSAGE_INVALID_ENVELOPE,
  ERROR_MESSAGE_RELAY_TIMEOUT,
  ERROR_MESSAGE_WORKSPACE_OFFLINE,
  HTTP_METHOD_GET,
  HTTP_METHOD_POST,
  HTTP_STATUS_SWITCHING_PROTOCOLS,
  ONE,
  WS_READY_STATE_CLOSING,
  WS_READY_STATE_OPEN,
  ZERO,
} from "./constants.js";
import {
  decodeBoundedWebSocketFrame,
  parseClientRelayEnvelope,
  serializeRelayEnvelope,
} from "./envelopes.js";
import { parseAndValidateMcpRequest } from "./mcpPayload.js";
import {
  createDarkNotFoundResponse,
  createMcpAcceptedResponse,
  createMcpJsonResponse,
  createMcpJsonRpcErrorResponse,
  createMethodNotAllowedResponse,
  createUpgradeRequiredResponse,
} from "./responses.js";
import type {
  RelayDurableObjectState,
  RelayRuntime,
  RelayTimerHandle,
  RelayWebSocket,
} from "./types.js";

interface PendingRequest<TSocket extends RelayWebSocket> {
  readonly requestId: string;
  readonly rpcId: JsonRpcId;
  readonly socket: TSocket;
  readonly timer: RelayTimerHandle;
  resolve(response: Response): void;
}

interface CliSessionAttachment {
  readonly sessionId: string;
}

function readIncomingSessionId(request: Request): string | null {
  const raw = request.headers.get(HEADER_DIRPEEK_SESSION_ID);
  if (raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === ZERO ||
    trimmed.length > RELAY_WS_MAX_SESSION_ID_LENGTH
  ) {
    return null;
  }
  return trimmed;
}

function isReconnectHeaderSet(request: Request): boolean {
  const raw = request.headers.get(HEADER_DIRPEEK_RECONNECT);
  return raw !== null && raw.trim() === RELAY_WS_RECONNECT_HEADER_VALUE;
}

function readSocketSessionId(socket: RelayWebSocket): string | null {
  if (typeof socket.deserializeAttachment !== "function") {
    return null;
  }
  let raw: unknown;
  try {
    raw = socket.deserializeAttachment();
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const candidate = (raw as Record<string, unknown>)["sessionId"];
  if (
    typeof candidate !== "string" ||
    candidate.length === ZERO ||
    candidate.length > RELAY_WS_MAX_SESSION_ID_LENGTH
  ) {
    return null;
  }
  return candidate;
}

export function createCloudflareRuntime(): RelayRuntime<WebSocket> {
  return {
    createWebSocketPair(): readonly [WebSocket, WebSocket] {
      const pair = new WebSocketPair();
      const clientSocket = pair[ZERO];
      const serverSocket = pair[ONE];
      return [clientSocket, serverSocket];
    },
    createAutoResponsePair(
      request: string,
      response: string,
    ): WebSocketRequestResponsePair {
      return new WebSocketRequestResponsePair(request, response);
    },
    createUpgradeResponse(
      clientSocket: WebSocket,
      headers: Record<string, string>,
    ): Response {
      return new Response(null, {
        status: HTTP_STATUS_SWITCHING_PROTOCOLS,
        webSocket: clientSocket,
        headers,
      });
    },
    createRequestId(): string {
      return crypto.randomUUID();
    },
  };
}

function mapRelayErrorStatus(code: number): number {
  if (code === WORKSPACE_OFFLINE) {
    return HTTP_STATUS_SERVICE_UNAVAILABLE;
  }
  if (code === RELAY_TIMEOUT) {
    return HTTP_STATUS_GATEWAY_TIMEOUT;
  }
  if (code === PARSE_ERROR || code === INVALID_REQUEST) {
    return HTTP_STATUS_BAD_REQUEST;
  }
  return HTTP_STATUS_OK;
}

export class RelaySession<TSocket extends RelayWebSocket = WebSocket> {
  private readonly ctx: RelayDurableObjectState<TSocket>;
  private readonly runtime: RelayRuntime<TSocket>;
  private readonly pendingRequests = new Map<string, PendingRequest<TSocket>>();
  private readonly closedSockets = new WeakSet<TSocket>();
  private activeSessionId: string | null = null;

  constructor(
    ctx: RelayDurableObjectState<TSocket>,
    runtime: RelayRuntime<TSocket>,
  ) {
    this.ctx = ctx;
    this.runtime = runtime;
    this.ctx.setWebSocketAutoResponse(
      this.runtime.createAutoResponsePair(
        RELAY_WS_PING_MESSAGE,
        RELAY_WS_PONG_MESSAGE,
      ),
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    if (url.pathname === RELAY_ROUTE_WS) {
      if (method !== HTTP_METHOD_GET) {
        return createMethodNotAllowedResponse(ALLOW_HEADER_WS, false);
      }
      const upgradeHeader = request.headers.get(HEADER_UPGRADE);
      if (
        upgradeHeader === null ||
        upgradeHeader.toLowerCase() !== WEBSOCKET_UPGRADE_VALUE
      ) {
        return createUpgradeRequiredResponse();
      }
      return this.handleWebSocketUpgrade(request);
    }

    if (url.pathname === RELAY_ROUTE_MCP) {
      if (method !== HTTP_METHOD_POST) {
        return createMethodNotAllowedResponse(CORS_ALLOW_METHODS_MCP, true);
      }
      return this.handleMcpRequest(request);
    }

    return createDarkNotFoundResponse();
  }

  async webSocketMessage(
    ws: TSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (this.closedSockets.has(ws)) {
      return;
    }

    const decoded = decodeBoundedWebSocketFrame(
      message,
      MAX_RELAY_PAYLOAD_BYTES,
    );
    if (decoded.status === "too_large") {
      this.sendRelayErrorFrame(
        ws,
        INVALID_REQUEST,
        ERROR_MESSAGE_FRAME_TOO_LARGE,
      );
      return;
    }
    if (decoded.status === "invalid_utf8") {
      this.sendRelayErrorFrame(
        ws,
        PARSE_ERROR,
        ERROR_MESSAGE_INVALID_ENVELOPE,
      );
      return;
    }

    if (decoded.text === RELAY_WS_PING_MESSAGE) {
      this.safeSend(ws, RELAY_WS_PONG_MESSAGE);
      return;
    }

    const envelope = parseClientRelayEnvelope(decoded.text);
    if (envelope === null) {
      this.sendRelayErrorFrame(
        ws,
        INVALID_REQUEST,
        ERROR_MESSAGE_INVALID_ENVELOPE,
      );
      return;
    }

    switch (envelope.type) {
      case RELAY_ENVELOPE_PING: {
        const pongEnvelope: RelayPongEnvelope = {
          type: RELAY_ENVELOPE_PONG,
          ...(envelope.timestamp !== undefined
            ? { timestamp: envelope.timestamp }
            : {}),
        };
        this.safeSend(ws, serializeRelayEnvelope(pongEnvelope));
        return;
      }

      case RELAY_ENVELOPE_PONG:
        return;

      case RELAY_ENVELOPE_MCP_RESPONSE: {
        const pending = this.pendingRequests.get(envelope.requestId);
        if (pending === undefined || pending.socket !== ws) {
          return;
        }
        this.pendingRequests.delete(envelope.requestId);
        clearTimeout(pending.timer);
        if (envelope.payload === null) {
          pending.resolve(createMcpAcceptedResponse());
          return;
        }
        pending.resolve(
          createMcpJsonResponse(envelope.payload, HTTP_STATUS_OK),
        );
        return;
      }

      case RELAY_ENVELOPE_ERROR: {
        if (envelope.requestId === undefined) {
          return;
        }
        const pending = this.pendingRequests.get(envelope.requestId);
        if (pending === undefined || pending.socket !== ws) {
          return;
        }
        this.pendingRequests.delete(envelope.requestId);
        clearTimeout(pending.timer);
        pending.resolve(
          createMcpJsonRpcErrorResponse(
            pending.rpcId,
            envelope.code,
            envelope.message,
            mapRelayErrorStatus(envelope.code),
          ),
        );
        return;
      }
    }
  }

  async webSocketClose(
    ws: TSocket,
    code: number,
    reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    this.closedSockets.add(ws);
    this.failPendingRequestsForSocket(ws);
    if (
      ws.readyState === WS_READY_STATE_OPEN ||
      ws.readyState === WS_READY_STATE_CLOSING
    ) {
      try {
        ws.close(code, reason);
      } catch {
        return;
      }
    }
  }

  async webSocketError(ws: TSocket, _error: unknown): Promise<void> {
    this.closedSockets.add(ws);
    this.failPendingRequestsForSocket(ws);
    try {
      ws.close(WS_CLOSE_INTERNAL_ERROR);
    } catch {
      return;
    }
  }

  private getActiveSessionId(): string | null {
    const activeSocket = this.getActiveCliSocket();
    if (activeSocket !== null) {
      const attachedSessionId = readSocketSessionId(activeSocket);
      if (attachedSessionId !== null) {
        this.activeSessionId = attachedSessionId;
        return attachedSessionId;
      }
    }
    return this.activeSessionId;
  }

  private rejectStaleReconnect(): Response {
    const [clientSocket, serverSocket] = this.runtime.createWebSocketPair();
    this.ctx.acceptWebSocket(serverSocket, []);
    this.closedSockets.add(serverSocket);
    try {
      serverSocket.close(
        WS_CLOSE_REPLACED_BY_NEW_SESSION,
        WS_CLOSE_REASON_REPLACED,
      );
    } catch {
      return this.runtime.createUpgradeResponse(clientSocket, {
        ...RELAY_SECURITY_HEADERS,
      });
    }
    return this.runtime.createUpgradeResponse(clientSocket, {
      ...RELAY_SECURITY_HEADERS,
    });
  }

  private handleWebSocketUpgrade(request: Request): Response {
    const incomingSessionId = readIncomingSessionId(request);
    const isReconnect = isReconnectHeaderSet(request);
    const currentSessionId = this.getActiveSessionId();

    if (
      isReconnect &&
      currentSessionId !== null &&
      incomingSessionId !== currentSessionId
    ) {
      return this.rejectStaleReconnect();
    }

    const existingSockets = this.ctx.getWebSockets(RELAY_WS_TAG_CLI);
    for (const oldSocket of existingSockets) {
      this.closedSockets.add(oldSocket);
      this.failPendingRequestsForSocket(oldSocket);
      try {
        oldSocket.close(
          WS_CLOSE_REPLACED_BY_NEW_SESSION,
          WS_CLOSE_REASON_REPLACED,
        );
      } catch {
        continue;
      }
    }

    this.failAllPendingRequests();

    const [clientSocket, serverSocket] = this.runtime.createWebSocketPair();
    this.ctx.acceptWebSocket(serverSocket, [RELAY_WS_TAG_CLI]);
    const effectiveSessionId =
      incomingSessionId ?? this.runtime.createRequestId();
    const attachment: CliSessionAttachment = {
      sessionId: effectiveSessionId,
    };
    if (typeof serverSocket.serializeAttachment === "function") {
      try {
        serverSocket.serializeAttachment(attachment);
      } catch {
        this.activeSessionId = effectiveSessionId;
      }
    }
    this.activeSessionId = effectiveSessionId;

    return this.runtime.createUpgradeResponse(clientSocket, {
      ...RELAY_SECURITY_HEADERS,
    });
  }

  private getActiveCliSocket(): TSocket | null {
    const sockets = this.ctx.getWebSockets(RELAY_WS_TAG_CLI);
    for (let index = sockets.length - ONE; index >= ZERO; index -= ONE) {
      const candidate = sockets[index];
      if (
        candidate !== undefined &&
        !this.closedSockets.has(candidate) &&
        candidate.readyState === WS_READY_STATE_OPEN
      ) {
        return candidate;
      }
    }
    return null;
  }

  private async handleMcpRequest(request: Request): Promise<Response> {
    const parsed = await parseAndValidateMcpRequest(request);
    if (!parsed.ok) {
      return parsed.response;
    }

    const activeSocket = this.getActiveCliSocket();
    if (activeSocket === null) {
      return createMcpJsonRpcErrorResponse(
        parsed.request.id ?? null,
        WORKSPACE_OFFLINE,
        ERROR_MESSAGE_WORKSPACE_OFFLINE,
        HTTP_STATUS_SERVICE_UNAVAILABLE,
      );
    }

    const requestId = this.runtime.createRequestId();
    const envelope: RelayRequestEnvelope = {
      type: RELAY_ENVELOPE_MCP_REQUEST,
      requestId,
      payload: parsed.request,
    };
    const serialized = serializeRelayEnvelope(envelope);

    if (parsed.request.id === undefined) {
      try {
        activeSocket.send(serialized);
      } catch {
        this.closedSockets.add(activeSocket);
        this.failPendingRequestsForSocket(activeSocket);
        return createMcpJsonRpcErrorResponse(
          null,
          WORKSPACE_OFFLINE,
          ERROR_MESSAGE_WORKSPACE_OFFLINE,
          HTTP_STATUS_SERVICE_UNAVAILABLE,
        );
      }
      return createMcpAcceptedResponse();
    }

    const rpcId = parsed.request.id;
    return new Promise<Response>((resolve) => {
      const timer = setTimeout(() => {
        const current = this.pendingRequests.get(requestId);
        if (current === undefined) {
          return;
        }
        this.pendingRequests.delete(requestId);
        current.resolve(
          createMcpJsonRpcErrorResponse(
            current.rpcId,
            RELAY_TIMEOUT,
            ERROR_MESSAGE_RELAY_TIMEOUT,
            HTTP_STATUS_GATEWAY_TIMEOUT,
          ),
        );
      }, RELAY_REQUEST_TIMEOUT_MS);

      this.pendingRequests.set(requestId, {
        requestId,
        rpcId,
        socket: activeSocket,
        timer,
        resolve,
      });

      try {
        activeSocket.send(serialized);
      } catch {
        const current = this.pendingRequests.get(requestId);
        if (current !== undefined) {
          this.pendingRequests.delete(requestId);
          clearTimeout(current.timer);
          current.resolve(
            createMcpJsonRpcErrorResponse(
              current.rpcId,
              WORKSPACE_OFFLINE,
              ERROR_MESSAGE_WORKSPACE_OFFLINE,
              HTTP_STATUS_SERVICE_UNAVAILABLE,
            ),
          );
        }
        this.closedSockets.add(activeSocket);
        this.failPendingRequestsForSocket(activeSocket);
      }
    });
  }

  private failPendingRequestsForSocket(socket: TSocket): void {
    const entries = Array.from(this.pendingRequests.values());
    for (const entry of entries) {
      if (entry.socket !== socket) {
        continue;
      }
      this.pendingRequests.delete(entry.requestId);
      clearTimeout(entry.timer);
      entry.resolve(
        createMcpJsonRpcErrorResponse(
          entry.rpcId,
          WORKSPACE_OFFLINE,
          ERROR_MESSAGE_WORKSPACE_OFFLINE,
          HTTP_STATUS_SERVICE_UNAVAILABLE,
        ),
      );
    }
  }

  private failAllPendingRequests(): void {
    const entries = Array.from(this.pendingRequests.values());
    for (const entry of entries) {
      this.pendingRequests.delete(entry.requestId);
      clearTimeout(entry.timer);
      entry.resolve(
        createMcpJsonRpcErrorResponse(
          entry.rpcId,
          WORKSPACE_OFFLINE,
          ERROR_MESSAGE_WORKSPACE_OFFLINE,
          HTTP_STATUS_SERVICE_UNAVAILABLE,
        ),
      );
    }
  }

  private sendRelayErrorFrame(
    ws: TSocket,
    code: number,
    message: string,
  ): void {
    const errorEnvelope: RelayErrorEnvelope = {
      type: RELAY_ENVELOPE_ERROR,
      code,
      message,
    };
    this.safeSend(ws, serializeRelayEnvelope(errorEnvelope));
  }

  private safeSend(ws: TSocket, payload: string): void {
    try {
      ws.send(payload);
    } catch {
      return;
    }
  }
}
