import {
  ERROR_MESSAGE_UNSUPPORTED_MEDIA_TYPE,
  HEADER_CONTENT_TYPE,
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_PAYLOAD_TOO_LARGE,
  HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
  INVALID_REQUEST,
  isJsonContentTypeHeader,
  MAX_RELAY_PAYLOAD_BYTES,
  parseJsonRpcRequestBytes,
  type JsonRpcRequest,
} from "@dirpeek/shared";
import {
  CONTENT_LENGTH_PATTERN,
  ERROR_MESSAGE_PAYLOAD_TOO_LARGE,
  HEADER_CONTENT_LENGTH,
  ZERO,
} from "./constants.js";
import { createMcpJsonRpcErrorResponse } from "./responses.js";

export type McpPayloadResult =
  | { readonly ok: true; readonly request: JsonRpcRequest }
  | { readonly ok: false; readonly response: Response };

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
  if (!isJsonContentTypeHeader(request.headers.get(HEADER_CONTENT_TYPE))) {
    return {
      ok: false,
      response: createMcpJsonRpcErrorResponse(
        null,
        INVALID_REQUEST,
        ERROR_MESSAGE_UNSUPPORTED_MEDIA_TYPE,
        HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
      ),
    };
  }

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

  const parsed = parseJsonRpcRequestBytes(bodyBytes);
  if (!parsed.ok) {
    return {
      ok: false,
      response: createMcpJsonRpcErrorResponse(
        parsed.id,
        parsed.code,
        parsed.message,
        HTTP_STATUS_BAD_REQUEST,
      ),
    };
  }

  return {
    ok: true,
    request: parsed.request,
  };
}
