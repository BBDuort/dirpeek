import { DurableObject } from "cloudflare:workers";
import { createCloudflareRuntime, RelaySession } from "./session.js";
import type { RelayEnv, RelayRuntime } from "./types.js";

export class DirpeekRelayDurableObject extends DurableObject<RelayEnv> {
  private readonly session: RelaySession;

  constructor(ctx: DurableObjectState, env: RelayEnv, runtime?: RelayRuntime) {
    super(ctx, env);
    this.session = new RelaySession(ctx, runtime ?? createCloudflareRuntime());
  }

  override fetch(request: Request): Promise<Response> {
    return this.session.fetch(request);
  }

  override webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    return this.session.webSocketMessage(ws, message);
  }

  override webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ): Promise<void> {
    return this.session.webSocketClose(ws, code, reason, wasClean);
  }

  override webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    return this.session.webSocketError(ws, error);
  }
}
