import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import {
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_PAYLOAD_TOO_LARGE,
  INVALID_REQUEST,
  JSON_RPC_VERSION,
  PARSE_ERROR,
  type JsonRpcId,
  type JsonRpcRequest,
} from "@dirpeek/shared";
import { ONE, ZERO } from "../constants.js";
import {
  LOCAL_MCP_CONTENT_LENGTH_PATTERN,
  LOCAL_MCP_CONTENT_TYPE_JSON_MEDIA,
  LOCAL_MCP_CONTENT_TYPE_PARAM_SEPARATOR,
  LOCAL_MCP_ERROR_INVALID_REQUEST,
  LOCAL_MCP_ERROR_PARSE_ERROR,
  LOCAL_MCP_ERROR_PAYLOAD_TOO_LARGE,
  LOCAL_MCP_ERROR_UNSUPPORTED_MEDIA_TYPE,
  LOCAL_MCP_HEADER_CONTENT_LENGTH_LOWER,
  LOCAL_MCP_HEADER_CONTENT_TYPE_LOWER,
  LOCAL_MCP_HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
  LOCAL_MCP_UTF8_DECODER_LABEL,
} from "./constants.js";

export type LocalMcpPayloadResult =
  | { readonly ok: true; readonly request: JsonRpcRequest }
  | {
      readonly ok: false;
      readonly aborted: true;
    }
  | {
      readonly ok: false;
      readonly aborted: false;
      readonly status: number;
      readonly id: JsonRpcId;
      readonly code: number;
      readonly message: string;
      readonly closeConnection: boolean;
    };

type BoundedReadResult =
  | { readonly status: "ok"; readonly body: Buffer }
  | { readonly status: "too_large" }
  | { readonly status: "aborted" };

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

export function isJsonContentType(headers: IncomingHttpHeaders): boolean {
  const rawContentType = headers[LOCAL_MCP_HEADER_CONTENT_TYPE_LOWER];
  if (typeof rawContentType !== "string") {
    return false;
  }
  const mediaType = rawContentType
    .split(LOCAL_MCP_CONTENT_TYPE_PARAM_SEPARATOR)[ZERO]
    ?.trim()
    .toLowerCase();
  return mediaType === LOCAL_MCP_CONTENT_TYPE_JSON_MEDIA;
}

function exceedsDeclaredContentLength(
  headers: IncomingHttpHeaders,
  maxBytes: number,
): boolean {
  const rawLength = headers[LOCAL_MCP_HEADER_CONTENT_LENGTH_LOWER];
  if (typeof rawLength !== "string") {
    return false;
  }
  const trimmed = rawLength.trim();
  if (!LOCAL_MCP_CONTENT_LENGTH_PATTERN.test(trimmed)) {
    return false;
  }
  return Number(trimmed) > maxBytes;
}

export function readBoundedIncomingBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<BoundedReadResult> {
  if (exceedsDeclaredContentLength(req.headers, maxBytes)) {
    req.pause();
    return Promise.resolve({ status: "too_large" });
  }

  return new Promise<BoundedReadResult>((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = ZERO;
    let settled = false;

    const cleanup = (): void => {
      req.removeListener("data", onData);
      req.removeListener("end", onEnd);
      req.removeListener("error", onError);
      req.removeListener("close", onClose);
    };

    const finish = (result: BoundedReadResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(result);
    };

    const onData = (chunk: Buffer | string): void => {
      if (settled) {
        return;
      }
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.byteLength;
      if (totalBytes > maxBytes) {
        chunks.length = ZERO;
        req.pause();
        finish({ status: "too_large" });
        return;
      }
      chunks.push(buffer);
    };

    const onEnd = (): void => {
      finish({ status: "ok", body: Buffer.concat(chunks, totalBytes) });
    };

    const onError = (): void => {
      chunks.length = ZERO;
      finish({ status: "aborted" });
    };

    const onClose = (): void => {
      if (!req.complete) {
        chunks.length = ZERO;
        finish({ status: "aborted" });
      }
    };

    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("close", onClose);
  });
}

export async function parseAndValidateLocalMcpRequest(
  req: IncomingMessage,
  maxPayloadBytes: number,
): Promise<LocalMcpPayloadResult> {
  if (!isJsonContentType(req.headers)) {
    req.pause();
    return {
      ok: false,
      aborted: false,
      status: LOCAL_MCP_HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
      id: null,
      code: INVALID_REQUEST,
      message: LOCAL_MCP_ERROR_UNSUPPORTED_MEDIA_TYPE,
      closeConnection: true,
    };
  }

  const readResult = await readBoundedIncomingBody(req, maxPayloadBytes);
  if (readResult.status === "aborted") {
    return {
      ok: false,
      aborted: true,
    };
  }
  if (readResult.status === "too_large") {
    return {
      ok: false,
      aborted: false,
      status: HTTP_STATUS_PAYLOAD_TOO_LARGE,
      id: null,
      code: INVALID_REQUEST,
      message: LOCAL_MCP_ERROR_PAYLOAD_TOO_LARGE,
      closeConnection: true,
    };
  }

  let parsedValue: unknown;
  try {
    const decoder = new TextDecoder(LOCAL_MCP_UTF8_DECODER_LABEL, {
      fatal: true,
      ignoreBOM: false,
    });
    const bodyText = decoder.decode(readResult.body);
    parsedValue = JSON.parse(bodyText);
  } catch {
    return {
      ok: false,
      aborted: false,
      status: HTTP_STATUS_BAD_REQUEST,
      id: null,
      code: PARSE_ERROR,
      message: LOCAL_MCP_ERROR_PARSE_ERROR,
      closeConnection: false,
    };
  }

  if (!isPlainRecord(parsedValue)) {
    return {
      ok: false,
      aborted: false,
      status: HTTP_STATUS_BAD_REQUEST,
      id: null,
      code: INVALID_REQUEST,
      message: LOCAL_MCP_ERROR_INVALID_REQUEST,
      closeConnection: false,
    };
  }

  const hasIdKey = Object.prototype.hasOwnProperty.call(parsedValue, "id");
  const rawId = parsedValue["id"];
  const candidateId: JsonRpcId =
    hasIdKey && isValidJsonRpcId(rawId) ? rawId : null;

  if (parsedValue["jsonrpc"] !== JSON_RPC_VERSION) {
    return {
      ok: false,
      aborted: false,
      status: HTTP_STATUS_BAD_REQUEST,
      id: candidateId,
      code: INVALID_REQUEST,
      message: LOCAL_MCP_ERROR_INVALID_REQUEST,
      closeConnection: false,
    };
  }

  const method = parsedValue["method"];
  if (typeof method !== "string" || method.length < ONE) {
    return {
      ok: false,
      aborted: false,
      status: HTTP_STATUS_BAD_REQUEST,
      id: candidateId,
      code: INVALID_REQUEST,
      message: LOCAL_MCP_ERROR_INVALID_REQUEST,
      closeConnection: false,
    };
  }

  if (hasIdKey && rawId !== undefined && !isValidJsonRpcId(rawId)) {
    return {
      ok: false,
      aborted: false,
      status: HTTP_STATUS_BAD_REQUEST,
      id: null,
      code: INVALID_REQUEST,
      message: LOCAL_MCP_ERROR_INVALID_REQUEST,
      closeConnection: false,
    };
  }

  const params = parsedValue["params"];
  if (params !== undefined && !isPlainRecord(params)) {
    return {
      ok: false,
      aborted: false,
      status: HTTP_STATUS_BAD_REQUEST,
      id: candidateId,
      code: INVALID_REQUEST,
      message: LOCAL_MCP_ERROR_INVALID_REQUEST,
      closeConnection: false,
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
