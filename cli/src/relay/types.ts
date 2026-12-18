import type { ToolName } from "@dirpeek/shared";
import type { McpDispatcher } from "../mcp/dispatcher.js";

export type RelayClientState =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "replaced"
  | "workspace_conflict"
  | "auth_failed"
  | "relay_not_found"
  | "stopped";

export type RelayAuditStatus = "ok" | "error";

export interface RelayAuditEvent {
  readonly timestamp: string;
  readonly requestId: string;
  readonly method: string;
  readonly toolName?: ToolName;
  readonly summary: string;
  readonly responseBytes: number;
  readonly durationMs: number;
  readonly status: RelayAuditStatus;
  readonly errorCode?: number;
  readonly isNotification: boolean;
}

export interface RelayCloseInfo {
  readonly code: number;
  readonly reason: string;
}

export interface RelayAuthFailedInfo {
  readonly statusCode: number;
  readonly message: string;
}

export interface RelayNotFoundInfo {
  readonly statusCode: number;
  readonly message: string;
}

export interface RelayReconnectInfo {
  readonly attempt: number;
  readonly delayMs: number;
}

export interface RelayBackoffConfig {
  readonly initialDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly multiplier?: number;
  readonly jitterRatio?: number;
  readonly random?: () => number;
}

export interface RelayClientOptions {
  readonly relayUrl: string;
  readonly secret: string;
  readonly dispatcher: McpDispatcher;
  readonly workspaceExplicit?: boolean;
  readonly sessionId?: string;
  readonly heartbeatIntervalMs?: number;
  readonly pongTimeoutMs?: number;
  readonly handshakeTimeoutMs?: number;
  readonly confirmationTimeoutMs?: number;
  readonly maxPayloadBytes?: number;
  readonly closeTimeoutMs?: number;
  readonly backoff?: RelayBackoffConfig;
  readonly onStateChange?: (state: RelayClientState) => void;
  readonly onConnected?: (workspaceName: string) => void;
  readonly onDisconnected?: (info: RelayCloseInfo) => void;
  readonly onReplaced?: (info: RelayCloseInfo) => void;
  readonly onWorkspaceConflict?: (info: RelayCloseInfo) => void;
  readonly onAuthFailed?: (info: RelayAuthFailedInfo) => void;
  readonly onRelayNotFound?: (info: RelayNotFoundInfo) => void;
  readonly onReconnectScheduled?: (info: RelayReconnectInfo) => void;
  readonly onAuditEvent?: (event: RelayAuditEvent) => void;
  readonly onError?: (error: Error) => void;
}

export interface RelayClient {
  readonly wsUrl: string;
  getState(): RelayClientState;
  start(): void;
  stop(): Promise<void>;
}
