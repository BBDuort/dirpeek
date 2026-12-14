import { randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo, Socket } from "node:net";
import {
  CORS_ALLOW_METHODS_MCP,
  HTTP_STATUS_OK,
  INTERNAL_ERROR,
  MAX_RELAY_PAYLOAD_BYTES,
  RELAY_MCP_PATH_PREFIX,
  RELAY_ROUTE_HEALTH,
  RELAY_ROUTE_MCP,
  type JsonRpcId,
  type JsonRpcRequest,
} from "@dirpeek/shared";
import { ONE, POSIX_SEPARATOR, UTF8_ENCODING, ZERO } from "../constants.js";
import {
  classifyResponseAuditStatus,
  createAuditEvent,
} from "../relay/audit.js";
import {
  assertValidLocalSessionToken,
  authenticateLocalMcpRequest,
} from "./auth.js";
import {
  LOCAL_MCP_ALLOW_HEADER_HEALTH,
  LOCAL_MCP_DOUBLE_PATH_SEPARATOR,
  LOCAL_MCP_EPHEMERAL_PORT,
  LOCAL_MCP_ERROR_DISPATCH_FAILED,
  LOCAL_MCP_ERROR_INVALID_BOUND_ADDRESS,
  LOCAL_MCP_ERROR_INVALID_MAX_PAYLOAD,
  LOCAL_MCP_ERROR_INVALID_PORT,
  LOCAL_MCP_ERROR_RESPONSE_TOO_LARGE,
  LOCAL_MCP_HOST_PORT_SEPARATOR,
  LOCAL_MCP_HTTP_METHOD_GET,
  LOCAL_MCP_HTTP_METHOD_OPTIONS,
  LOCAL_MCP_HTTP_METHOD_POST,
  LOCAL_MCP_HTTP_PROTOCOL,
  LOCAL_MCP_LOOPBACK_HOST,
  LOCAL_MCP_MAX_PORT,
  LOCAL_MCP_MIN_PORT,
  LOCAL_MCP_URL_PARSE_BASE,
} from "./constants.js";
import { parseAndValidateLocalMcpRequest } from "./payload.js";
import {
  writeLocalCorsPreflight,
  writeLocalDarkNotFound,
  writeLocalHealthResponse,
  writeLocalMcpAccepted,
  writeLocalMcpJsonResponse,
  writeLocalMcpJsonRpcError,
  writeLocalMethodNotAllowed,
  writeLocalUnauthorized,
} from "./responses.js";
import type {
  LocalMcpEndpointInfo,
  LocalMcpHttpServer,
  LocalMcpHttpServerOptions,
} from "./types.js";

type McpRouteMatch =
  | { readonly matched: true; readonly pathToken: string | null }
  | { readonly matched: false };

function toError(value: unknown): Error {
  if (value instanceof Error) {
    return value;
  }
  return new Error(String(value));
}

function assertValidPort(port: number): number {
  if (
    !Number.isInteger(port) ||
    port < LOCAL_MCP_MIN_PORT ||
    port > LOCAL_MCP_MAX_PORT
  ) {
    throw new Error(LOCAL_MCP_ERROR_INVALID_PORT);
  }
  return port;
}

function assertValidMaxPayloadBytes(maxPayloadBytes: number): number {
  if (!Number.isInteger(maxPayloadBytes) || maxPayloadBytes < ONE) {
    throw new Error(LOCAL_MCP_ERROR_INVALID_MAX_PAYLOAD);
  }
  return maxPayloadBytes;
}

function parseIncomingUrl(rawUrl: string | undefined): URL | null {
  if (
    typeof rawUrl !== "string" ||
    !rawUrl.startsWith(POSIX_SEPARATOR) ||
    rawUrl.startsWith(LOCAL_MCP_DOUBLE_PATH_SEPARATOR)
  ) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl, LOCAL_MCP_URL_PARSE_BASE);
    if (parsed.origin !== LOCAL_MCP_URL_PARSE_BASE) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function matchMcpRoute(pathname: string): McpRouteMatch {
  if (pathname === RELAY_ROUTE_MCP) {
    return { matched: true, pathToken: null };
  }
  if (pathname.startsWith(RELAY_MCP_PATH_PREFIX)) {
    const segment = pathname.slice(RELAY_MCP_PATH_PREFIX.length);
    if (segment.length === ZERO || segment.includes(POSIX_SEPARATOR)) {
      return { matched: false };
    }
    return { matched: true, pathToken: segment };
  }
  return { matched: false };
}

function buildEndpointInfo(port: number, token: string): LocalMcpEndpointInfo {
  const baseUrl = `${LOCAL_MCP_HTTP_PROTOCOL}${LOCAL_MCP_LOOPBACK_HOST}${LOCAL_MCP_HOST_PORT_SEPARATOR}${port}`;
  const mcpUrl = `${baseUrl}${RELAY_MCP_PATH_PREFIX}${encodeURIComponent(token)}`;
  return {
    host: LOCAL_MCP_LOOPBACK_HOST,
    port,
    baseUrl,
    mcpUrl,
  };
}

function isAddressInfo(address: string | AddressInfo | null): address is AddressInfo {
  return typeof address === "object" && address !== null;
}

export function createLocalMcpHttpServer(
  options: LocalMcpHttpServerOptions,
): LocalMcpHttpServer {
  const token = assertValidLocalSessionToken(options.token);
  const listenPort = assertValidPort(options.port ?? LOCAL_MCP_EPHEMERAL_PORT);
  const maxPayloadBytes = assertValidMaxPayloadBytes(
    options.maxPayloadBytes ?? MAX_RELAY_PAYLOAD_BYTES,
  );

  const openSockets = new Set<Socket>();
  let server: Server | null = null;
  let endpointInfo: LocalMcpEndpointInfo | null = null;
  let startPromise: Promise<LocalMcpEndpointInfo> | null = null;
  let stopPromise: Promise<void> | null = null;
  let stopping = false;
  let inFlightRequests = ZERO;

  async function dispatchMcpRequest(
    request: JsonRpcRequest,
    res: ServerResponse,
  ): Promise<void> {
    const requestId = randomUUID();
    const startedAtMs = Date.now();
    const isNotification = request.id === undefined;

    try {
      const response = await options.dispatcher.dispatch(request);
      const durationMs = Date.now() - startedAtMs;

      if (response === null) {
        writeLocalMcpAccepted(res);
        options.onAuditEvent?.(
          createAuditEvent({
            requestId,
            request,
            responseBytes: ZERO,
            durationMs,
            status: "ok",
            isNotification: true,
          }),
        );
        return;
      }

      const serialized = JSON.stringify(response);
      const responseBytes = Buffer.byteLength(serialized, UTF8_ENCODING);

      if (responseBytes > maxPayloadBytes) {
        const responseId: JsonRpcId = request.id ?? null;
        const errorBytes = writeLocalMcpJsonRpcError(
          res,
          responseId,
          INTERNAL_ERROR,
          LOCAL_MCP_ERROR_RESPONSE_TOO_LARGE,
          HTTP_STATUS_OK,
        );
        options.onAuditEvent?.(
          createAuditEvent({
            requestId,
            request,
            responseBytes: errorBytes,
            durationMs,
            status: "error",
            errorCode: INTERNAL_ERROR,
            isNotification,
          }),
        );
        return;
      }

      const writtenBytes = writeLocalMcpJsonResponse(
        res,
        serialized,
        HTTP_STATUS_OK,
      );
      const classification = classifyResponseAuditStatus(response);
      options.onAuditEvent?.(
        createAuditEvent({
          requestId,
          request,
          responseBytes: writtenBytes,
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
      const responseId: JsonRpcId = request.id ?? null;
      const errorBytes = writeLocalMcpJsonRpcError(
        res,
        responseId,
        INTERNAL_ERROR,
        LOCAL_MCP_ERROR_DISPATCH_FAILED,
        HTTP_STATUS_OK,
      );
      options.onAuditEvent?.(
        createAuditEvent({
          requestId,
          request,
          responseBytes: errorBytes,
          durationMs,
          status: "error",
          errorCode: INTERNAL_ERROR,
          isNotification,
        }),
      );
    }
  }

  async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const rawUrl = req.url ?? "";
    const parsedUrl = parseIncomingUrl(rawUrl);
    if (parsedUrl === null) {
      writeLocalDarkNotFound(res);
      return;
    }

    const method = (req.method ?? "").toUpperCase();

    if (parsedUrl.pathname === RELAY_ROUTE_HEALTH) {
      if (method !== LOCAL_MCP_HTTP_METHOD_GET) {
        writeLocalMethodNotAllowed(res, LOCAL_MCP_ALLOW_HEADER_HEALTH, false);
        return;
      }
      writeLocalHealthResponse(res);
      return;
    }

    const mcpRoute = matchMcpRoute(parsedUrl.pathname);
    if (mcpRoute.matched) {
      if (method === LOCAL_MCP_HTTP_METHOD_OPTIONS) {
        writeLocalCorsPreflight(res);
        return;
      }
      if (method !== LOCAL_MCP_HTTP_METHOD_POST) {
        writeLocalMethodNotAllowed(res, CORS_ALLOW_METHODS_MCP, true);
        return;
      }

      const authenticated = authenticateLocalMcpRequest(
        req.headers,
        parsedUrl,
        rawUrl,
        token,
        mcpRoute.pathToken,
      );
      if (!authenticated || (options.isTokenCurrent && !(await options.isTokenCurrent()))) {
        req.pause();
        writeLocalUnauthorized(res, true, true);
        return;
      }

      const validated = await parseAndValidateLocalMcpRequest(
        req,
        maxPayloadBytes,
      );
      if (!validated.ok) {
        if (!validated.aborted) {
          writeLocalMcpJsonRpcError(
            res,
            validated.id,
            validated.code,
            validated.message,
            validated.status,
            validated.closeConnection,
          );
        }
        return;
      }

      await dispatchMcpRequest(validated.request, res);
      return;
    }

    writeLocalDarkNotFound(res);
  }

  function onHttpRequest(req: IncomingMessage, res: ServerResponse): void {
    inFlightRequests += ONE;
    void handleRequest(req, res)
      .catch((error: unknown) => {
        options.onError?.(toError(error));
        if (!res.writableEnded && !res.destroyed) {
          writeLocalMcpJsonRpcError(
            res,
            null,
            INTERNAL_ERROR,
            LOCAL_MCP_ERROR_DISPATCH_FAILED,
            HTTP_STATUS_OK,
            true,
          );
        }
      })
      .finally(() => {
        inFlightRequests -= ONE;
        if (stopping && server !== null && inFlightRequests === ZERO) {
          server.closeIdleConnections();
        }
      });
  }

  function start(): Promise<LocalMcpEndpointInfo> {
    if (endpointInfo !== null) {
      return Promise.resolve(endpointInfo);
    }
    if (startPromise !== null) {
      return startPromise;
    }

    stopping = false;
    stopPromise = null;

    const httpServer = createServer(onHttpRequest);
    server = httpServer;

    httpServer.on("connection", (socket: Socket) => {
      openSockets.add(socket);
      socket.on("close", () => {
        openSockets.delete(socket);
      });
    });

    startPromise = new Promise<LocalMcpEndpointInfo>((resolve, reject) => {
      const onError = (error: Error): void => {
        httpServer.removeListener("listening", onListening);
        server = null;
        startPromise = null;
        reject(error);
      };

      const onListening = (): void => {
        httpServer.removeListener("error", onError);
        const boundAddress = httpServer.address();
        if (!isAddressInfo(boundAddress)) {
          httpServer.close();
          server = null;
          startPromise = null;
          reject(new Error(LOCAL_MCP_ERROR_INVALID_BOUND_ADDRESS));
          return;
        }
        const info = buildEndpointInfo(boundAddress.port, token);
        endpointInfo = info;
        httpServer.on("error", (runtimeError: Error) => {
          options.onError?.(runtimeError);
        });
        resolve(info);
      };

      httpServer.once("error", onError);
      httpServer.once("listening", onListening);
      httpServer.listen(listenPort, LOCAL_MCP_LOOPBACK_HOST);
    });

    return startPromise;
  }

  function stop(): Promise<void> {
    if (stopPromise !== null) {
      return stopPromise;
    }
    if (server === null) {
      endpointInfo = null;
      return Promise.resolve();
    }

    stopping = true;
    const activeServer = server;
    endpointInfo = null;
    startPromise = null;

    stopPromise = new Promise<void>((resolve) => {
      activeServer.close(() => {
        if (server === activeServer) {
          server = null;
        }
        openSockets.clear();
        resolve();
      });

      activeServer.closeIdleConnections();
      if (inFlightRequests === ZERO) {
        activeServer.closeAllConnections();
        for (const socket of openSockets) {
          socket.destroy();
        }
      }
    });

    return stopPromise;
  }

  return {
    start,
    stop,
    getEndpointInfo(): LocalMcpEndpointInfo | null {
      return endpointInfo;
    },
  };
}
