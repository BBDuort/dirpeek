import {
  CORS_ALLOW_METHODS_MCP,
  HEADER_DIRPEEK_ASSIGNED_WORKSPACE,
  HEADER_DIRPEEK_RECONNECT,
  HEADER_DIRPEEK_WORKSPACE,
  HEADER_UPGRADE,
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_GATEWAY_TIMEOUT,
  HTTP_STATUS_OK,
  HTTP_STATUS_PAYLOAD_TOO_LARGE,
  HTTP_STATUS_SERVICE_UNAVAILABLE,
  INVALID_REQUEST,
  MAX_RELAY_FRAME_BYTES,
  MCP_METHOD_TOOLS_CALL,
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
  HTTP_METHOD_GET,
  HTTP_METHOD_POST,
  HTTP_STATUS_SWITCHING_PROTOCOLS,
  ONE,
  RELAY_WS_TAG_LEGACY,
  WS_CLOSE_ABNORMAL,
  WS_READY_STATE_CLOSING,
  WS_READY_STATE_OPEN,
  ZERO,
} from "./constants.js";
import {
  decodeBoundedWebSocketFrame,
  exceedsFrameLimit,
  parseClientRelayEnvelope,
  serializeRelayEnvelope,
} from "./envelopes.js";
import { parseAndValidateMcpRequest } from "./mcpPayload.js";
import { SupersededSessions } from "./supersededSessions.js";
import {
  createDarkNotFoundResponse,
  createMcpAcceptedResponse,
  createMcpJsonResponse,
  createMcpJsonRpcErrorResponse,
  createMethodNotAllowedResponse,
  createUpgradeRequiredResponse,
  createWorkspaceOfflineResponse,
} from "./responses.js";
import type {
  RelayDurableObjectState,
  RelayRuntime,
  RelayTimerHandle,
  RelayWebSocket,
} from "./types.js";
import { assignWorkspace } from "./workspaceAssignment.js";
import { routeWorkspaceRequest } from "./workspaceRouting.js";
import { activeWorkspaces, readWorkspaceHeaders } from "./workspaceSockets.js";

interface PendingRequest {
  readonly rpcId: JsonRpcId;
  readonly timer: RelayTimerHandle;
  resolve(response: Response): void;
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
  private readonly pendingRequests = new WeakMap<TSocket, Map<string, PendingRequest>>();
  private readonly closedSockets = new WeakSet<TSocket>();
  private readonly superseded = new SupersededSessions();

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
      MAX_RELAY_FRAME_BYTES,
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
        const pending = this.takePendingRequest(ws, envelope.requestId);
        if (pending === undefined) {
          return;
        }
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
        const pending = this.takePendingRequest(ws, envelope.requestId);
        if (pending === undefined) {
          return;
        }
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
    if (code === WS_CLOSE_ABNORMAL) {
      this.closeSocket(ws);
      return;
    }
    this.closeSocket(ws, code, reason);
  }

  async webSocketError(ws: TSocket, _error: unknown): Promise<void> {
    this.closeSocket(ws, WS_CLOSE_INTERNAL_ERROR);
  }

  private closeSocket(ws: TSocket, code?: number, reason?: string): void {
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

  private handleWebSocketUpgrade(request: Request): Response {
    const incoming = readWorkspaceHeaders(
      request.headers,
      () => this.runtime.createRequestId(),
    );
    if (incoming === null) {
      return new Response(null, {
        status: HTTP_STATUS_BAD_REQUEST,
        headers: RELAY_SECURITY_HEADERS,
      });
    }

    const reconnect =
      request.headers.get(HEADER_DIRPEEK_RECONNECT) === RELAY_WS_RECONNECT_HEADER_VALUE;
    const legacy = !request.headers.has(HEADER_DIRPEEK_WORKSPACE);
    const assignment = assignWorkspace(
      activeWorkspaces(this.ctx, this.closedSockets),
      incoming,
      reconnect,
      this.superseded,
      legacy ? new Set(this.ctx.getWebSockets(RELAY_WS_TAG_LEGACY)) : undefined,
    );
    const [clientSocket, serverSocket] = this.runtime.createWebSocketPair();
    if (!assignment.accepted) {
      this.ctx.acceptWebSocket(serverSocket, []);
      this.closeSocket(serverSocket, assignment.code, assignment.reason);
      return this.runtime.createUpgradeResponse(clientSocket, { ...RELAY_SECURITY_HEADERS });
    }

    const tags = legacy ? [RELAY_WS_TAG_CLI, RELAY_WS_TAG_LEGACY] : [RELAY_WS_TAG_CLI];
    this.ctx.acceptWebSocket(serverSocket, tags);
    try {
      serverSocket.serializeAttachment({
        ...incoming,
        workspace: assignment.workspace,
      });
    } catch {
      this.closeSocket(serverSocket, WS_CLOSE_INTERNAL_ERROR);
      return this.runtime.createUpgradeResponse(clientSocket, { ...RELAY_SECURITY_HEADERS });
    }
    if (assignment.replace !== undefined) {
      const previous = assignment.replace;
      if (previous.workspaceKey !== null && previous.sessionId !== incoming.sessionId) {
        this.superseded.remember(previous.workspaceKey, previous.sessionId);
      }
      this.closeSocket(
        previous.socket,
        WS_CLOSE_REPLACED_BY_NEW_SESSION,
        WS_CLOSE_REASON_REPLACED,
      );
    }
    return this.runtime.createUpgradeResponse(clientSocket, {
      ...RELAY_SECURITY_HEADERS,
      [HEADER_DIRPEEK_ASSIGNED_WORKSPACE]: assignment.workspace,
    });
  }

  private async handleMcpRequest(request: Request): Promise<Response> {
    const parsed = await parseAndValidateMcpRequest(request);
    if (!parsed.ok) {
      return parsed.response;
    }

    const route = routeWorkspaceRequest(
      parsed.request,
      activeWorkspaces(this.ctx, this.closedSockets),
    );
    if ("response" in route) {
      return route.response;
    }
    const { socket, request: payload } = route;
    const requestId = this.runtime.createRequestId();
    const envelope: RelayRequestEnvelope = {
      type: RELAY_ENVELOPE_MCP_REQUEST,
      requestId,
      payload,
    };
    const serialized = serializeRelayEnvelope(envelope);
    if (exceedsFrameLimit(serialized, MAX_RELAY_FRAME_BYTES)) {
      return payload.id === undefined
        ? createMcpAcceptedResponse()
        : createMcpJsonRpcErrorResponse(
            payload.id,
            INVALID_REQUEST,
            ERROR_MESSAGE_FRAME_TOO_LARGE,
            HTTP_STATUS_PAYLOAD_TOO_LARGE,
          );
    }

    if (payload.id === undefined) {
      try {
        socket.send(serialized);
      } catch {
        this.closeSocket(socket, WS_CLOSE_INTERNAL_ERROR);
        if (payload.method !== MCP_METHOD_TOOLS_CALL) {
          return createWorkspaceOfflineResponse(null);
        }
      }
      return createMcpAcceptedResponse();
    }

    const rpcId = payload.id;
    return new Promise<Response>((resolve) => {
      const timer = setTimeout(() => {
        const current = this.takePendingRequest(socket, requestId);
        if (current === undefined) {
          return;
        }
        current.resolve(
          createMcpJsonRpcErrorResponse(
            current.rpcId,
            RELAY_TIMEOUT,
            ERROR_MESSAGE_RELAY_TIMEOUT,
            HTTP_STATUS_GATEWAY_TIMEOUT,
          ),
        );
      }, RELAY_REQUEST_TIMEOUT_MS);

      let requests = this.pendingRequests.get(socket);
      if (!requests) {
        requests = new Map();
        this.pendingRequests.set(socket, requests);
      }
      requests.set(requestId, { rpcId, timer, resolve });

      try {
        socket.send(serialized);
      } catch {
        this.closeSocket(socket, WS_CLOSE_INTERNAL_ERROR);
      }
    });
  }

  private takePendingRequest(
    socket: TSocket,
    requestId: string,
  ): PendingRequest | undefined {
    const requests = this.pendingRequests.get(socket);
    const pending = requests?.get(requestId);
    if (pending) {
      requests?.delete(requestId);
      clearTimeout(pending.timer);
    }
    return pending;
  }

  private failPendingRequestsForSocket(socket: TSocket): void {
    const requests = this.pendingRequests.get(socket);
    if (!requests) {
      return;
    }
    this.pendingRequests.delete(socket);
    for (const entry of requests.values()) {
      clearTimeout(entry.timer);
      entry.resolve(createWorkspaceOfflineResponse(entry.rpcId));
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
