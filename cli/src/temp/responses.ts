import type { ServerResponse } from "node:http";
import {
  CONTENT_TYPE_JSON,
  CORS_ALLOW_HEADERS_MCP,
  CORS_ALLOW_METHODS_MCP,
  CORS_ALLOW_ORIGIN_ALL,
  CORS_MAX_AGE_SECONDS,
  HEADER_ACCESS_CONTROL_ALLOW_HEADERS,
  HEADER_ACCESS_CONTROL_ALLOW_METHODS,
  HEADER_ACCESS_CONTROL_ALLOW_ORIGIN,
  HEADER_ACCESS_CONTROL_MAX_AGE,
  HEADER_CONTENT_TYPE,
  HTTP_STATUS_ACCEPTED,
  HTTP_STATUS_METHOD_NOT_ALLOWED,
  HTTP_STATUS_NO_CONTENT,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_OK,
  HTTP_STATUS_UNAUTHORIZED,
  JSON_RPC_VERSION,
  RELAY_SECURITY_HEADERS,
  type JsonRpcErrorResponse,
  type JsonRpcId,
  type RelayHealthResponse,
} from "@dirpeek/shared";
import { UTF8_ENCODING, ZERO } from "../constants.js";
import {
  LOCAL_MCP_CONNECTION_CLOSE,
  LOCAL_MCP_HEADER_ALLOW,
  LOCAL_MCP_HEADER_CONNECTION,
  LOCAL_MCP_HEADER_CONTENT_LENGTH,
} from "./constants.js";

function createSecurityHeaders(
  extra?: Record<string, string>,
): Record<string, string> {
  return {
    ...RELAY_SECURITY_HEADERS,
    ...extra,
  };
}

function writeEmptyResponse(
  res: ServerResponse,
  status: number,
  headers: Record<string, string>,
): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.writeHead(status, headers);
  res.end();
}

function writeBodyResponse(
  res: ServerResponse,
  status: number,
  headers: Record<string, string>,
  body: string,
): number {
  const payloadBuffer = Buffer.from(body, UTF8_ENCODING);
  if (res.writableEnded || res.destroyed) {
    return ZERO;
  }
  res.writeHead(status, {
    ...headers,
    [LOCAL_MCP_HEADER_CONTENT_LENGTH]: String(payloadBuffer.byteLength),
  });
  res.end(payloadBuffer);
  return payloadBuffer.byteLength;
}

export function writeLocalDarkNotFound(res: ServerResponse): void {
  writeEmptyResponse(res, HTTP_STATUS_NOT_FOUND, createSecurityHeaders());
}

export function writeLocalMethodNotAllowed(
  res: ServerResponse,
  allowHeader: string,
  includeCors: boolean,
): void {
  writeEmptyResponse(
    res,
    HTTP_STATUS_METHOD_NOT_ALLOWED,
    createSecurityHeaders({
      [LOCAL_MCP_HEADER_ALLOW]: allowHeader,
      ...(includeCors
        ? {
            [HEADER_ACCESS_CONTROL_ALLOW_ORIGIN]: CORS_ALLOW_ORIGIN_ALL,
          }
        : {}),
    }),
  );
}

export function writeLocalUnauthorized(
  res: ServerResponse,
  includeCors: boolean,
  closeConnection = false,
): void {
  writeEmptyResponse(
    res,
    HTTP_STATUS_UNAUTHORIZED,
    createSecurityHeaders({
      ...(includeCors
        ? {
            [HEADER_ACCESS_CONTROL_ALLOW_ORIGIN]: CORS_ALLOW_ORIGIN_ALL,
          }
        : {}),
      ...(closeConnection
        ? {
            [LOCAL_MCP_HEADER_CONNECTION]: LOCAL_MCP_CONNECTION_CLOSE,
          }
        : {}),
    }),
  );
}

export function writeLocalHealthResponse(res: ServerResponse): void {
  const payload: RelayHealthResponse = { ok: true };
  writeBodyResponse(
    res,
    HTTP_STATUS_OK,
    createSecurityHeaders({
      [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON,
    }),
    JSON.stringify(payload),
  );
}

export function writeLocalCorsPreflight(res: ServerResponse): void {
  writeEmptyResponse(
    res,
    HTTP_STATUS_NO_CONTENT,
    createSecurityHeaders({
      [HEADER_ACCESS_CONTROL_ALLOW_ORIGIN]: CORS_ALLOW_ORIGIN_ALL,
      [HEADER_ACCESS_CONTROL_ALLOW_METHODS]: CORS_ALLOW_METHODS_MCP,
      [HEADER_ACCESS_CONTROL_ALLOW_HEADERS]: CORS_ALLOW_HEADERS_MCP,
      [HEADER_ACCESS_CONTROL_MAX_AGE]: String(CORS_MAX_AGE_SECONDS),
    }),
  );
}

export function writeLocalMcpAccepted(res: ServerResponse): void {
  writeEmptyResponse(
    res,
    HTTP_STATUS_ACCEPTED,
    createSecurityHeaders({
      [HEADER_ACCESS_CONTROL_ALLOW_ORIGIN]: CORS_ALLOW_ORIGIN_ALL,
    }),
  );
}

export function writeLocalMcpJsonResponse(
  res: ServerResponse,
  serializedBody: string,
  status: number = HTTP_STATUS_OK,
  closeConnection = false,
): number {
  return writeBodyResponse(
    res,
    status,
    createSecurityHeaders({
      [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON,
      [HEADER_ACCESS_CONTROL_ALLOW_ORIGIN]: CORS_ALLOW_ORIGIN_ALL,
      ...(closeConnection
        ? {
            [LOCAL_MCP_HEADER_CONNECTION]: LOCAL_MCP_CONNECTION_CLOSE,
          }
        : {}),
    }),
    serializedBody,
  );
}

export function writeLocalMcpJsonRpcError(
  res: ServerResponse,
  id: JsonRpcId,
  code: number,
  message: string,
  status: number,
  closeConnection = false,
): number {
  const errorResponse: JsonRpcErrorResponse = {
    jsonrpc: JSON_RPC_VERSION,
    id,
    error: {
      code,
      message,
    },
  };
  return writeLocalMcpJsonResponse(
    res,
    JSON.stringify(errorResponse),
    status,
    closeConnection,
  );
}
