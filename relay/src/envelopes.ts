import {
  JSON_RPC_VERSION,
  RELAY_ENVELOPE_ERROR,
  RELAY_ENVELOPE_MCP_RESPONSE,
  RELAY_ENVELOPE_PING,
  RELAY_ENVELOPE_PONG,
  type JsonRpcId,
  type JsonRpcResponse,
  type RelayClientToServerEnvelope,
  type RelayServerToClientEnvelope,
} from "@dirpeek/shared";
import { ONE, UTF8_ENCODING, ZERO } from "./constants.js";

const textEncoder = new TextEncoder();

export type DecodedFrameResult =
  | { readonly status: "ok"; readonly text: string }
  | { readonly status: "too_large" }
  | { readonly status: "invalid_utf8" };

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

function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return (
    value === undefined ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

export function exceedsFrameLimit(message: string, maxBytes: number): boolean {
  return message.length > maxBytes || textEncoder.encode(message).byteLength > maxBytes;
}

export function decodeBoundedWebSocketFrame(
  message: string | ArrayBuffer,
  maxBytes: number,
): DecodedFrameResult {
  if (typeof message === "string") {
    if (exceedsFrameLimit(message, maxBytes)) {
      return { status: "too_large" };
    }
    return { status: "ok", text: message };
  }

  if (message.byteLength > maxBytes) {
    return { status: "too_large" };
  }

  try {
    const decoder = new TextDecoder(UTF8_ENCODING, {
      fatal: true,
      ignoreBOM: false,
    });
    return { status: "ok", text: decoder.decode(message) };
  } catch {
    return { status: "invalid_utf8" };
  }
}

export function isValidJsonRpcResponse(
  value: unknown,
): value is JsonRpcResponse {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (value["jsonrpc"] !== JSON_RPC_VERSION) {
    return false;
  }
  if (
    !Object.prototype.hasOwnProperty.call(value, "id") ||
    !isValidJsonRpcId(value["id"])
  ) {
    return false;
  }

  const hasResult = Object.prototype.hasOwnProperty.call(value, "result");
  const hasError = Object.prototype.hasOwnProperty.call(value, "error");
  if (hasResult === hasError) {
    return false;
  }

  if (hasError) {
    const errorObj = value["error"];
    if (!isPlainRecord(errorObj)) {
      return false;
    }
    const code = errorObj["code"];
    const message = errorObj["message"];
    if (typeof code !== "number" || !Number.isFinite(code)) {
      return false;
    }
    if (typeof message !== "string") {
      return false;
    }
  }

  return true;
}

export function parseClientRelayEnvelope(
  text: string,
): RelayClientToServerEnvelope | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }

  if (!isPlainRecord(raw)) {
    return null;
  }

  const envelopeType = raw["type"];
  switch (envelopeType) {
    case RELAY_ENVELOPE_MCP_RESPONSE: {
      const requestId = raw["requestId"];
      const payload = raw["payload"];
      if (typeof requestId !== "string" || requestId.length < ONE) {
        return null;
      }
      if (payload !== null && !isValidJsonRpcResponse(payload)) {
        return null;
      }
      return {
        type: RELAY_ENVELOPE_MCP_RESPONSE,
        requestId,
        payload,
      };
    }

    case RELAY_ENVELOPE_PING: {
      const timestamp = raw["timestamp"];
      if (!isOptionalFiniteNumber(timestamp)) {
        return null;
      }
      return {
        type: RELAY_ENVELOPE_PING,
        ...(timestamp !== undefined ? { timestamp } : {}),
      };
    }

    case RELAY_ENVELOPE_PONG: {
      const timestamp = raw["timestamp"];
      if (!isOptionalFiniteNumber(timestamp)) {
        return null;
      }
      return {
        type: RELAY_ENVELOPE_PONG,
        ...(timestamp !== undefined ? { timestamp } : {}),
      };
    }

    case RELAY_ENVELOPE_ERROR: {
      const requestId = raw["requestId"];
      const code = raw["code"];
      const message = raw["message"];
      if (
        requestId !== undefined &&
        (typeof requestId !== "string" || requestId.length === ZERO)
      ) {
        return null;
      }
      if (typeof code !== "number" || !Number.isFinite(code)) {
        return null;
      }
      if (typeof message !== "string") {
        return null;
      }
      return {
        type: RELAY_ENVELOPE_ERROR,
        ...(requestId !== undefined ? { requestId } : {}),
        code,
        message,
      };
    }

    default:
      return null;
  }
}

export function serializeRelayEnvelope(
  envelope: RelayServerToClientEnvelope,
): string {
  return JSON.stringify(envelope);
}
