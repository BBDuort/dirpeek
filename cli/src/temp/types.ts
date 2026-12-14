import type { McpDispatcher } from "../mcp/dispatcher.js";
import type { RelayAuditEvent } from "../relay/types.js";

export interface LocalMcpHttpServerOptions {
  readonly dispatcher: McpDispatcher;
  readonly token: string;
  readonly isTokenCurrent?: () => Promise<boolean>;
  readonly port?: number;
  readonly maxPayloadBytes?: number;
  readonly onAuditEvent?: (event: RelayAuditEvent) => void;
  readonly onError?: (error: Error) => void;
}

export interface LocalMcpEndpointInfo {
  readonly host: string;
  readonly port: number;
  readonly baseUrl: string;
  readonly mcpUrl: string;
}

export interface LocalMcpHttpServer {
  start(): Promise<LocalMcpEndpointInfo>;
  stop(): Promise<void>;
  getEndpointInfo(): LocalMcpEndpointInfo | null;
}
