import {
  JSON_RPC_VERSION,
  MCP_METHOD_TOOLS_CALL,
  RELAY_ENVELOPE_MCP_RESPONSE,
  type JsonRpcRequest,
  type RelayRequestEnvelope,
  type RelayResponseEnvelope,
} from "@dirpeek/shared";
import { expect, vi } from "vitest";
import { ONE, ZERO } from "../src/constants.js";
import type { FakeWebSocket, RelayTestHarness } from "./helpers.js";

const SHA256_HEX_LENGTH = 64;
export const KEY_A = "a".repeat(SHA256_HEX_LENGTH);
export const KEY_B = "b".repeat(SHA256_HEX_LENGTH);
export const KEY_C = "c".repeat(SHA256_HEX_LENGTH);
export const RPC_ID = "workspace-call";

export function callTool(name: string, args?: unknown): JsonRpcRequest {
  return {
    jsonrpc: JSON_RPC_VERSION,
    id: RPC_ID,
    method: MCP_METHOD_TOOLS_CALL,
    params: { name, ...(args !== undefined ? { arguments: args } : {}) },
  };
}

export async function readForwarded(socket: FakeWebSocket): Promise<RelayRequestEnvelope> {
  await vi.waitFor(() => expect(socket.sentMessages).toHaveLength(ONE));
  return JSON.parse(String(socket.sentMessages[ZERO])) as RelayRequestEnvelope;
}

export function reply(
  harness: RelayTestHarness,
  socket: FakeWebSocket,
  request: RelayRequestEnvelope,
  result: unknown,
): Promise<void> {
  const response: RelayResponseEnvelope = {
    type: RELAY_ENVELOPE_MCP_RESPONSE,
    requestId: request.requestId,
    payload: { jsonrpc: JSON_RPC_VERSION, id: request.payload.id ?? null, result },
  };
  return harness.getDurableObject().webSocketMessage(
    socket as unknown as WebSocket,
    JSON.stringify(response),
  );
}
