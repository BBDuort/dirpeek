import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import {
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_PAYLOAD_TOO_LARGE,
  HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
  INVALID_REQUEST,
  isJsonContentTypeHeader,
  parseJsonRpcRequestBytes,
  type JsonRpcId,
  type JsonRpcRequest,
} from "@dirpeek/shared";
import { ZERO } from "../constants.js";
import {
  LOCAL_MCP_CONTENT_LENGTH_PATTERN,
  LOCAL_MCP_ERROR_PAYLOAD_TOO_LARGE,
  LOCAL_MCP_ERROR_UNSUPPORTED_MEDIA_TYPE,
  LOCAL_MCP_HEADER_CONTENT_LENGTH_LOWER,
  LOCAL_MCP_HEADER_CONTENT_TYPE_LOWER,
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

export function isJsonContentType(headers: IncomingHttpHeaders): boolean {
  const rawContentType = headers[LOCAL_MCP_HEADER_CONTENT_TYPE_LOWER];
  return isJsonContentTypeHeader(
    typeof rawContentType === "string" ? rawContentType : null,
  );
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
      status: HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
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

  const parsed = parseJsonRpcRequestBytes(readResult.body);
  if (!parsed.ok) {
    return {
      ok: false,
      aborted: false,
      status: HTTP_STATUS_BAD_REQUEST,
      id: parsed.id,
      code: parsed.code,
      message: parsed.message,
      closeConnection: false,
    };
  }

  return {
    ok: true,
    request: parsed.request,
  };
}
