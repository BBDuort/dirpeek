import {
  JSON_RPC_VERSION,
  RELAY_ENVELOPE_ERROR,
  RELAY_ENVELOPE_MCP_REQUEST,
  RELAY_ENVELOPE_PING,
  RELAY_ENVELOPE_PONG,
  type JsonRpcId,
  type JsonRpcRequest,
  type RelayClientToServerEnvelope,
  type RelayServerToClientEnvelope,
} from "@dirpeek/shared";
import type { RawData } from "ws";
import { ONE, UTF8_ENCODING, ZERO } from "../constants.js";

export type DecodedInboundFrame =
  | { readonly status: "ok"; readonly text: string }
  | { readonly status: "too_large" }
  | { readonly status: "invalid_utf8" };

export type EncodedOutboundEnvelope =
  | { readonly ok: true; readonly text: string; readonly byteLength: number }
  | { readonly ok: false; readonly byteLength: number };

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

function isValidJsonRpcRequest(value: unknown): value is JsonRpcRequest {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (value["jsonrpc"] !== JSON_RPC_VERSION) {
    return false;
  }
  const method = value["method"];
  if (typeof method !== "string" || method.length < ONE) {
    return false;
  }
  if (value["id"] !== undefined && !isValidJsonRpcId(value["id"])) {
    return false;
  }
  if (value["params"] !== undefined && !isPlainRecord(value["params"])) {
    return false;
  }
  return true;
}

function rawDataToUint8Array(
  data: RawData,
  maxBytes: number,
): Uint8Array | null {
  if (Buffer.isBuffer(data)) {
    if (data.byteLength > maxBytes) {
      return null;
    }
    return data;
  }

  if (Array.isArray(data)) {
    let totalBytes = ZERO;
    for (const chunk of data) {
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        return null;
      }
    }
    return Buffer.concat(data, totalBytes);
  }

  if (data.byteLength > maxBytes) {
    return null;
  }
  return new Uint8Array(data);
}

export function decodeBoundedRawData(
  data: RawData,
  maxBytes: number,
): DecodedInboundFrame {
  const bytes = rawDataToUint8Array(data, maxBytes);
  if (bytes === null) {
    return { status: "too_large" };
  }

  try {
    const decoder = new TextDecoder(UTF8_ENCODING, {
      fatal: true,
      ignoreBOM: false,
    });
    return { status: "ok", text: decoder.decode(bytes) };
  } catch {
    return { status: "invalid_utf8" };
  }
}

export function parseServerRelayEnvelope(
  text: string,
): RelayServerToClientEnvelope | null {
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
    case RELAY_ENVELOPE_MCP_REQUEST: {
      const requestId = raw["requestId"];
      const payload = raw["payload"];
      if (typeof requestId !== "string" || requestId.length < ONE) {
        return null;
      }
      if (!isValidJsonRpcRequest(payload)) {
        return null;
      }
      return {
        type: RELAY_ENVELOPE_MCP_REQUEST,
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

export function encodeBoundedRelayEnvelope(
  envelope: RelayClientToServerEnvelope,
  maxBytes: number,
): EncodedOutboundEnvelope {
  const text = JSON.stringify(envelope);
  const byteLength = Buffer.byteLength(text, UTF8_ENCODING);
  if (byteLength > maxBytes) {
    return { ok: false, byteLength };
  }
  return { ok: true, text, byteLength };
}
