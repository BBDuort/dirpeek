import {
  INVALID_REQUEST,
  JSON_RPC_VERSION,
  PARSE_ERROR,
} from "./constants.js";
import {
  CONTENT_TYPE_JSON_MEDIA,
  CONTENT_TYPE_PARAM_SEPARATOR,
  ERROR_MESSAGE_INVALID_REQUEST,
  ERROR_MESSAGE_PARSE_ERROR,
  UTF8_DECODER_ENCODING,
} from "./relayConstants.js";
import type { JsonRpcId, JsonRpcRequest } from "./types.js";

const FIRST_INDEX = 0;
const MIN_METHOD_LENGTH = 1;

export type JsonRpcRequestValidationResult =
  | { readonly ok: true; readonly request: JsonRpcRequest }
  | { readonly ok: false; readonly id: JsonRpcId };

export type JsonRpcBytesParseResult =
  | { readonly ok: true; readonly request: JsonRpcRequest }
  | {
      readonly ok: false;
      readonly id: JsonRpcId;
      readonly code: typeof PARSE_ERROR | typeof INVALID_REQUEST;
      readonly message: string;
    };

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

export function isJsonContentTypeHeader(
  rawContentType: string | null | undefined,
): boolean {
  if (typeof rawContentType !== "string") {
    return false;
  }
  const mediaType = rawContentType
    .split(CONTENT_TYPE_PARAM_SEPARATOR)[FIRST_INDEX]
    ?.trim()
    .toLowerCase();
  return mediaType === CONTENT_TYPE_JSON_MEDIA;
}

export function validateJsonRpcRequestObject(
  parsedValue: unknown,
): JsonRpcRequestValidationResult {
  if (!isPlainRecord(parsedValue)) {
    return { ok: false, id: null };
  }

  const hasIdKey = Object.prototype.hasOwnProperty.call(parsedValue, "id");
  const rawId = parsedValue["id"];
  const candidateId: JsonRpcId =
    hasIdKey && isValidJsonRpcId(rawId) ? rawId : null;

  if (parsedValue["jsonrpc"] !== JSON_RPC_VERSION) {
    return { ok: false, id: candidateId };
  }

  const method = parsedValue["method"];
  if (typeof method !== "string" || method.length < MIN_METHOD_LENGTH) {
    return { ok: false, id: candidateId };
  }

  if (hasIdKey && rawId !== undefined && !isValidJsonRpcId(rawId)) {
    return { ok: false, id: null };
  }

  const params = parsedValue["params"];
  if (params !== undefined && !isPlainRecord(params)) {
    return { ok: false, id: candidateId };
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

export function parseJsonRpcRequestBytes(
  bodyBytes: Uint8Array,
): JsonRpcBytesParseResult {
  let parsedValue: unknown;
  try {
    const decoder = new TextDecoder(UTF8_DECODER_ENCODING, {
      fatal: true,
      ignoreBOM: false,
    });
    const bodyText = decoder.decode(bodyBytes);
    parsedValue = JSON.parse(bodyText);
  } catch {
    return {
      ok: false,
      id: null,
      code: PARSE_ERROR,
      message: ERROR_MESSAGE_PARSE_ERROR,
    };
  }

  const validation = validateJsonRpcRequestObject(parsedValue);
  if (!validation.ok) {
    return {
      ok: false,
      id: validation.id,
      code: INVALID_REQUEST,
      message: ERROR_MESSAGE_INVALID_REQUEST,
    };
  }

  return {
    ok: true,
    request: validation.request,
  };
}
