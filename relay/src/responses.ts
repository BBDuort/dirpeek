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
  HEADER_UPGRADE,
  HTTP_STATUS_ACCEPTED,
  HTTP_STATUS_METHOD_NOT_ALLOWED,
  HTTP_STATUS_NO_CONTENT,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_OK,
  HTTP_STATUS_PAYLOAD_TOO_LARGE,
  HTTP_STATUS_SERVICE_UNAVAILABLE,
  HTTP_STATUS_UNAUTHORIZED,
  HTTP_STATUS_UPGRADE_REQUIRED,
  INTERNAL_ERROR,
  JSON_RPC_VERSION,
  MAX_RELAY_PAYLOAD_BYTES,
  RELAY_SECURITY_HEADERS,
  WEBSOCKET_UPGRADE_VALUE,
  WORKSPACE_OFFLINE,
  type JsonRpcErrorResponse,
  type JsonRpcId,
  type JsonRpcResponse,
  type RelayHealthResponse,
} from "@dirpeek/shared";
import {
  ERROR_MESSAGE_RESPONSE_TOO_LARGE,
  ERROR_MESSAGE_WORKSPACE_OFFLINE,
  HEADER_ALLOW,
} from "./constants.js";

const encoder = new TextEncoder();

function createSecurityHeaders(
  extra?: Record<string, string>,
): Record<string, string> {
  return {
    ...RELAY_SECURITY_HEADERS,
    ...extra,
  };
}

export function createDarkNotFoundResponse(): Response {
  return new Response(null, {
    status: HTTP_STATUS_NOT_FOUND,
    headers: createSecurityHeaders(),
  });
}

export function createMethodNotAllowedResponse(
  allowHeader: string,
  includeCors: boolean,
): Response {
  return new Response(null, {
    status: HTTP_STATUS_METHOD_NOT_ALLOWED,
    headers: createSecurityHeaders({
      [HEADER_ALLOW]: allowHeader,
      ...(includeCors
        ? {
            [HEADER_ACCESS_CONTROL_ALLOW_ORIGIN]: CORS_ALLOW_ORIGIN_ALL,
          }
        : {}),
    }),
  });
}

export function createUnauthorizedResponse(includeCors: boolean): Response {
  return new Response(null, {
    status: HTTP_STATUS_UNAUTHORIZED,
    headers: createSecurityHeaders(
      includeCors
        ? {
            [HEADER_ACCESS_CONTROL_ALLOW_ORIGIN]: CORS_ALLOW_ORIGIN_ALL,
          }
        : undefined,
    ),
  });
}

export function createUpgradeRequiredResponse(): Response {
  return new Response(null, {
    status: HTTP_STATUS_UPGRADE_REQUIRED,
    headers: createSecurityHeaders({
      [HEADER_UPGRADE]: WEBSOCKET_UPGRADE_VALUE,
    }),
  });
}

export function createHealthResponse(): Response {
  const payload: RelayHealthResponse = { ok: true };
  return new Response(JSON.stringify(payload), {
    status: HTTP_STATUS_OK,
    headers: createSecurityHeaders({
      [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON,
    }),
  });
}

export function createCorsPreflightResponse(): Response {
  return new Response(null, {
    status: HTTP_STATUS_NO_CONTENT,
    headers: createSecurityHeaders({
      [HEADER_ACCESS_CONTROL_ALLOW_ORIGIN]: CORS_ALLOW_ORIGIN_ALL,
      [HEADER_ACCESS_CONTROL_ALLOW_METHODS]: CORS_ALLOW_METHODS_MCP,
      [HEADER_ACCESS_CONTROL_ALLOW_HEADERS]: CORS_ALLOW_HEADERS_MCP,
      [HEADER_ACCESS_CONTROL_MAX_AGE]: String(CORS_MAX_AGE_SECONDS),
    }),
  });
}

export function createMcpAcceptedResponse(): Response {
  return new Response(null, {
    status: HTTP_STATUS_ACCEPTED,
    headers: createSecurityHeaders({
      [HEADER_ACCESS_CONTROL_ALLOW_ORIGIN]: CORS_ALLOW_ORIGIN_ALL,
    }),
  });
}

function jsonResponse(body: Uint8Array<ArrayBuffer>, status: number): Response {
  return new Response(body, {
    status,
    headers: createSecurityHeaders({
      [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON,
      [HEADER_ACCESS_CONTROL_ALLOW_ORIGIN]: CORS_ALLOW_ORIGIN_ALL,
    }),
  });
}

export function createMcpJsonResponse(
  payload: JsonRpcResponse,
  status: number = HTTP_STATUS_OK,
): Response {
  const body = encoder.encode(JSON.stringify(payload));
  if (body.byteLength <= MAX_RELAY_PAYLOAD_BYTES) {
    return jsonResponse(body, status);
  }
  const error: JsonRpcErrorResponse = {
    jsonrpc: JSON_RPC_VERSION,
    id: payload.id,
    error: { code: INTERNAL_ERROR, message: ERROR_MESSAGE_RESPONSE_TOO_LARGE },
  };
  const bounded = encoder.encode(JSON.stringify(error));
  return jsonResponse(
    bounded.byteLength <= MAX_RELAY_PAYLOAD_BYTES
      ? bounded
      : encoder.encode(JSON.stringify({ ...error, id: null })),
    HTTP_STATUS_PAYLOAD_TOO_LARGE,
  );
}

export function createMcpJsonRpcErrorResponse(
  id: JsonRpcId,
  code: number,
  message: string,
  status: number,
): Response {
  const errorResponse: JsonRpcErrorResponse = {
    jsonrpc: JSON_RPC_VERSION,
    id,
    error: {
      code,
      message,
    },
  };
  return createMcpJsonResponse(errorResponse, status);
}

export function createWorkspaceOfflineResponse(id: JsonRpcId | undefined): Response {
  if (id === undefined) {
    return createMcpAcceptedResponse();
  }
  return createMcpJsonRpcErrorResponse(
    id,
    WORKSPACE_OFFLINE,
    ERROR_MESSAGE_WORKSPACE_OFFLINE,
    HTTP_STATUS_SERVICE_UNAVAILABLE,
  );
}
