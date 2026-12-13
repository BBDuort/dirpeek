import { RELAY_SECRET_ENV_VAR } from "@dirpeek/shared";

export interface RelayDurableObjectId {
  toString(): string;
}

export interface RelayDurableObjectStub {
  fetch(request: Request): Promise<Response>;
}

export interface RelayDurableObjectNamespace<
  TId extends RelayDurableObjectId = DurableObjectId,
> {
  idFromName(name: string): TId;
  get(id: TId): RelayDurableObjectStub;
}

export interface RelayEnv {
  readonly [RELAY_SECRET_ENV_VAR]?: string;
  readonly RELAY_DO: RelayDurableObjectNamespace;
}

export interface RelayWebSocket {
  readonly readyState: number;
  send(message: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  serializeAttachment?(attachment: unknown): void;
  deserializeAttachment?(): unknown;
}

export interface RelayDurableObjectState<
  TSocket extends RelayWebSocket = WebSocket,
> {
  acceptWebSocket(ws: TSocket, tags?: string[]): void;
  getWebSockets(tag?: string): TSocket[];
  setWebSocketAutoResponse(maybeReqResp?: WebSocketRequestResponsePair): void;
}

export interface RelayRuntime<TSocket extends RelayWebSocket = WebSocket> {
  createWebSocketPair(): readonly [TSocket, TSocket];
  createAutoResponsePair(
    request: string,
    response: string,
  ): WebSocketRequestResponsePair;
  createUpgradeResponse(
    clientSocket: TSocket,
    headers: Record<string, string>,
  ): Response;
  createRequestId(): string;
}

export type RelayTimerHandle = ReturnType<typeof setTimeout>;
