import {
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_PAYLOAD_TOO_LARGE,
  INVALID_REQUEST,
  JSON_RPC_VERSION,
  MAX_RELAY_PAYLOAD_BYTES,
  PARSE_ERROR,
  type JsonRpcId,
  type JsonRpcRequest,
} from "@dirpeek/shared";
import {
  CONTENT_LENGTH_PATTERN,
  ERROR_MESSAGE_INVALID_REQUEST,
  ERROR_MESSAGE_PARSE_ERROR,
  ERROR_MESSAGE_PAYLOAD_TOO_LARGE,
  HEADER_CONTENT_LENGTH,
  ONE,
  UTF8_ENCODING,
  ZERO,
} from "./constants.js";
import { createMcpJsonRpcErrorResponse } from "./responses.js";

export type McpPayloadResult =
  | { readonly ok: true; readonly request: JsonRpcRequest }
  | { readonly ok: false; readonly response: Response };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidJsonRpcId(value: unknown): value is JsonRpcId {
  return (
    value === null ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function exceedsDeclaredContentLength(
  request: Request,
  maxBytes: number,
): boolean {
  const rawLength = request.headers.get(HEADER_CONTENT_LENGTH);
  if (rawLength === null) {
    return false;
  }
  const trimmed = rawLength.trim();
  if (!CONTENT_LENGTH_PATTERN.test(trimmed)) {
    return false;
  }
  return Number(trimmed) > maxBytes;
}

function concatUint8Arrays(
  chunks: readonly Uint8Array[],
  totalBytes: number,
): Uint8Array {
  const result = new Uint8Array(totalBytes);
  let offset = ZERO;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export async function readBoundedBodyBytes(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array | null> {
  if (exceedsDeclaredContentLength(request, maxBytes)) {
    return null;
  }

  if (request.body === null) {
    return new Uint8Array(ZERO);
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = ZERO;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return concatUint8Arrays(chunks, totalBytes);
}

export async function parseAndValidateMcpRequest(
  request: Request,
): Promise<McpPayloadResult> {
  const bodyBytes = await readBoundedBodyBytes(
    request,
    MAX_RELAY_PAYLOAD_BYTES,
  );
  if (bodyBytes === null) {
    return {
      ok: false,
      response: createMcpJsonRpcErrorResponse(
        null,
        INVALID_REQUEST,
        ERROR_MESSAGE_PAYLOAD_TOO_LARGE,
        HTTP_STATUS_PAYLOAD_TOO_LARGE,
      ),
    };
  }

  let parsedValue: unknown;
  try {
    const decoder = new TextDecoder(UTF8_ENCODING, {
      fatal: true,
      ignoreBOM: false,
    });
    const bodyText = decoder.decode(bodyBytes);
    parsedValue = JSON.parse(bodyText);
  } catch {
    return {
      ok: false,
      response: createMcpJsonRpcErrorResponse(
        null,
        PARSE_ERROR,
        ERROR_MESSAGE_PARSE_ERROR,
        HTTP_STATUS_BAD_REQUEST,
      ),
    };
  }

  if (!isPlainRecord(parsedValue)) {
    return {
      ok: false,
      response: createMcpJsonRpcErrorResponse(
        null,
        INVALID_REQUEST,
        ERROR_MESSAGE_INVALID_REQUEST,
        HTTP_STATUS_BAD_REQUEST,
      ),
    };
  }

  const hasIdKey = Object.prototype.hasOwnProperty.call(parsedValue, "id");
  const rawId = parsedValue["id"];
  const candidateId: JsonRpcId =
    hasIdKey && isValidJsonRpcId(rawId) ? rawId : null;

  if (parsedValue["jsonrpc"] !== JSON_RPC_VERSION) {
    return {
      ok: false,
      response: createMcpJsonRpcErrorResponse(
        candidateId,
        INVALID_REQUEST,
        ERROR_MESSAGE_INVALID_REQUEST,
        HTTP_STATUS_BAD_REQUEST,
      ),
    };
  }

  const method = parsedValue["method"];
  if (typeof method !== "string" || method.length < ONE) {
    return {
      ok: false,
      response: createMcpJsonRpcErrorResponse(
        candidateId,
        INVALID_REQUEST,
        ERROR_MESSAGE_INVALID_REQUEST,
        HTTP_STATUS_BAD_REQUEST,
      ),
    };
  }

  if (hasIdKey && rawId !== undefined && !isValidJsonRpcId(rawId)) {
    return {
      ok: false,
      response: createMcpJsonRpcErrorResponse(
        null,
        INVALID_REQUEST,
        ERROR_MESSAGE_INVALID_REQUEST,
        HTTP_STATUS_BAD_REQUEST,
      ),
    };
  }

  const params = parsedValue["params"];
  if (params !== undefined && !isPlainRecord(params)) {
    return {
      ok: false,
      response: createMcpJsonRpcErrorResponse(
        candidateId,
        INVALID_REQUEST,
        ERROR_MESSAGE_INVALID_REQUEST,
        HTTP_STATUS_BAD_REQUEST,
      ),
    };
  }

  const validated: JsonRpcRequest = {
    jsonrpc: JSON_RPC_VERSION,
    ...(hasIdKey && rawId !== undefined ? { id: rawId as JsonRpcId } : {}),
    method,
    ...(params !== undefined ? { params } : {}),
  };

  return {
    ok: true,
    request: validated,
  };
}
