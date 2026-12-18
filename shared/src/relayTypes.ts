import {
  RELAY_ENVELOPE_ERROR,
  RELAY_ENVELOPE_MCP_REQUEST,
  RELAY_ENVELOPE_MCP_RESPONSE,
  RELAY_ENVELOPE_PING,
  RELAY_ENVELOPE_PONG,
} from "./relayConstants.js";
import type { JsonRpcRequest, JsonRpcResponse } from "./types.js";

export interface RelayWorkspaceAttachment {
  readonly sessionId: string;
  readonly workspace: string;
  readonly workspaceKey: string | null;
  readonly explicit: boolean;
}

export interface RelayHealthResponse {
  ok: true;
}

export interface RelayRequestEnvelope {
  type: typeof RELAY_ENVELOPE_MCP_REQUEST;
  requestId: string;
  payload: JsonRpcRequest;
}

export interface RelayResponseEnvelope {
  type: typeof RELAY_ENVELOPE_MCP_RESPONSE;
  requestId: string;
  payload: JsonRpcResponse | null;
}

export interface RelayPingEnvelope {
  type: typeof RELAY_ENVELOPE_PING;
  timestamp?: number;
}

export interface RelayPongEnvelope {
  type: typeof RELAY_ENVELOPE_PONG;
  timestamp?: number;
}

export interface RelayErrorEnvelope {
  type: typeof RELAY_ENVELOPE_ERROR;
  requestId?: string;
  code: number;
  message: string;
}

export type RelayClientToServerEnvelope =
  | RelayResponseEnvelope
  | RelayPingEnvelope
  | RelayPongEnvelope
  | RelayErrorEnvelope;

export type RelayServerToClientEnvelope =
  | RelayRequestEnvelope
  | RelayPingEnvelope
  | RelayPongEnvelope
  | RelayErrorEnvelope;

export type RelayEnvelope =
  | RelayRequestEnvelope
  | RelayResponseEnvelope
  | RelayPingEnvelope
  | RelayPongEnvelope
  | RelayErrorEnvelope;
