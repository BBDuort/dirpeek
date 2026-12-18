import {
  AUTH_BEARER_PREFIX,
  CACHE_CONTROL_NO_STORE,
  CONTENT_TYPE_JSON,
  HEADER_AUTHORIZATION,
  HEADER_CACHE_CONTROL,
  HEADER_CONTENT_TYPE,
  HEADER_DIRPEEK_RECONNECT,
  HEADER_DIRPEEK_SESSION_ID,
  HEADER_DIRPEEK_WORKSPACE,
  HEADER_DIRPEEK_WORKSPACE_EXPLICIT,
  HEADER_DIRPEEK_WORKSPACE_KEY,
  HEADER_UPGRADE,
  HEADER_X_ROBOTS_TAG,
  RELAY_DO_SINGLETON_NAME,
  RELAY_ROUTE_MCP,
  RELAY_ROUTE_WS,
  RELAY_SECRET_ENV_VAR,
  RELAY_WS_RECONNECT_HEADER_VALUE,
  RELAY_WS_WORKSPACE_EXPLICIT_HEADER_VALUE,
  WEBSOCKET_UPGRADE_VALUE,
  X_ROBOTS_TAG_NOINDEX,
} from "@dirpeek/shared";
import { expect } from "vitest";
import {
  HTTP_METHOD_GET,
  HTTP_METHOD_POST,
  HTTP_STATUS_SWITCHING_PROTOCOLS,
  ONE,
  WS_READY_STATE_CLOSED,
  WS_READY_STATE_OPEN,
  ZERO,
} from "../src/constants.js";
import worker, {
  DirpeekRelayDurableObject,
  type RelayDurableObjectId,
  type RelayDurableObjectNamespace,
  type RelayDurableObjectState,
  type RelayEnv,
  type RelayRuntime,
  type RelayWebSocket,
} from "../src/index.js";

export const TEST_ORIGIN = "https://relay.dirpeek.test";
export const TEST_SECRET = "test-relay-secret-9f8e7d6c";
export const TEST_WRONG_SECRET = "wrong-relay-secret-00000000";

export interface CloseCall {
  readonly code: number | undefined;
  readonly reason: string | undefined;
}

export interface AutoResponseRecord {
  readonly request: string;
  readonly response: string;
}

export interface FakeUpgradeResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly webSocket: FakeWebSocket;
}

export class FakeWebSocket implements RelayWebSocket {
  readyState: number = WS_READY_STATE_OPEN;
  readonly sentMessages: Array<string | ArrayBuffer> = [];
  readonly closeCalls: CloseCall[] = [];
  throwOnSend = false;
  peer: FakeWebSocket | null = null;
  private serializedAttachment: string | null = null;

  send(message: string | ArrayBuffer): void {
    if (this.throwOnSend || this.readyState !== WS_READY_STATE_OPEN) {
      throw new Error("Socket is not open");
    }
    this.sentMessages.push(message);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
    this.readyState = WS_READY_STATE_CLOSED;
  }

  serializeAttachment(attachment: unknown): void {
    this.serializedAttachment = JSON.stringify(attachment);
  }

  deserializeAttachment(): unknown {
    if (this.serializedAttachment === null) {
      return null;
    }
    return JSON.parse(this.serializedAttachment) as unknown;
  }
}

export class FakeDurableObjectState
  implements RelayDurableObjectState<FakeWebSocket>
{
  private readonly taggedSockets: Array<{
    readonly socket: FakeWebSocket;
    readonly tags: readonly string[];
  }> = [];
  autoResponsePair: AutoResponseRecord | null = null;
  autoResponseCallCount = ZERO;
  keepClosedSocketsInList = false;

  acceptWebSocket(ws: FakeWebSocket, tags: string[] = []): void {
    this.taggedSockets.push({ socket: ws, tags: [...tags] });
  }

  getWebSockets(tag?: string): FakeWebSocket[] {
    return this.taggedSockets
      .filter((entry) => {
        if (
          !this.keepClosedSocketsInList &&
          entry.socket.readyState === WS_READY_STATE_CLOSED
        ) {
          return false;
        }
        return tag === undefined || entry.tags.includes(tag);
      })
      .map((entry) => entry.socket);
  }

  setWebSocketAutoResponse(maybeReqResp?: WebSocketRequestResponsePair): void {
    this.autoResponseCallCount += ONE;
    if (maybeReqResp === undefined) {
      this.autoResponsePair = null;
      return;
    }
    this.autoResponsePair = {
      request: maybeReqResp.request,
      response: maybeReqResp.response,
    };
  }
}

export class FakeRelayRuntime implements RelayRuntime<FakeWebSocket> {
  private requestCounter = ZERO;
  readonly createdPairs: Array<readonly [FakeWebSocket, FakeWebSocket]> = [];

  createWebSocketPair(): readonly [FakeWebSocket, FakeWebSocket] {
    const client = new FakeWebSocket();
    const server = new FakeWebSocket();
    client.peer = server;
    server.peer = client;
    const pair = [client, server] as const;
    this.createdPairs.push(pair);
    return pair;
  }

  createAutoResponsePair(
    request: string,
    response: string,
  ): WebSocketRequestResponsePair {
    return {
      request,
      response,
    } as WebSocketRequestResponsePair;
  }

  createUpgradeResponse(
    clientSocket: FakeWebSocket,
    headers: Record<string, string>,
  ): Response {
    const upgradeResponse: FakeUpgradeResponse = {
      status: HTTP_STATUS_SWITCHING_PROTOCOLS,
      headers: new Headers(headers),
      webSocket: clientSocket,
    };
    return upgradeResponse as unknown as Response;
  }

  createRequestId(): string {
    this.requestCounter += ONE;
    return `req-${this.requestCounter}`;
  }
}

export interface ConnectCliOptions {
  readonly secret?: string;
  readonly sessionId?: string;
  readonly reconnect?: boolean;
  readonly workspace?: string;
  readonly workspaceKey?: string;
  readonly explicit?: boolean;
}

export interface RelayTestHarness {
  readonly env: RelayEnv;
  readonly state: FakeDurableObjectState;
  readonly runtime: FakeRelayRuntime;
  readonly requestedNames: string[];
  readonly forwardedRequests: Request[];
  getDurableObject(): DirpeekRelayDurableObject;
  simulateHibernation(): DirpeekRelayDurableObject;
  dispatch(request: Request): Promise<Response>;
  connectCli(secretOrOptions?: string | ConnectCliOptions): Promise<{
    readonly response: FakeUpgradeResponse;
    readonly clientSocket: FakeWebSocket;
    readonly serverSocket: FakeWebSocket;
  }>;
  sendMcp(
    body: unknown,
    options?: {
      readonly path?: string;
      readonly secret?: string | null;
      readonly rawBody?: string | ReadableStream<Uint8Array>;
      readonly headers?: Record<string, string>;
    },
  ): Promise<Response>;
}

export function assertSecurityHeaders(response: {
  readonly headers: Headers;
}): void {
  expect(response.headers.get(HEADER_CACHE_CONTROL)).toBe(
    CACHE_CONTROL_NO_STORE,
  );
  expect(response.headers.get(HEADER_X_ROBOTS_TAG)).toBe(
    X_ROBOTS_TAG_NOINDEX,
  );
}

export function createRelayHarness(
  secret: string | null = TEST_SECRET,
): RelayTestHarness {
  const state = new FakeDurableObjectState();
  const runtime = new FakeRelayRuntime();
  const requestedNames: string[] = [];
  const forwardedRequests: Request[] = [];

  let currentDurableObject: DirpeekRelayDurableObject;

  const namespace: RelayDurableObjectNamespace<RelayDurableObjectId> = {
    idFromName(name: string): RelayDurableObjectId {
      requestedNames.push(name);
      return {
        toString(): string {
          return name;
        },
      };
    },
    get(_id: RelayDurableObjectId) {
      return {
        fetch(request: Request): Promise<Response> {
          forwardedRequests.push(request);
          return currentDurableObject.fetch(request);
        },
      };
    },
  };

  const env: RelayEnv = {
    ...(secret !== null ? { [RELAY_SECRET_ENV_VAR]: secret } : {}),
    RELAY_DO: namespace as unknown as RelayDurableObjectNamespace,
  };

  const createDurableObject = (): DirpeekRelayDurableObject =>
    new DirpeekRelayDurableObject(
      state as unknown as DurableObjectState,
      env,
      runtime as unknown as RelayRuntime,
    );

  currentDurableObject = createDurableObject();

  const dispatch = async (request: Request): Promise<Response> => {
    const fetchHandler = worker.fetch;
    if (fetchHandler === undefined) {
      throw new Error("Worker fetch handler is not defined");
    }
    return fetchHandler(
      request as unknown as Parameters<typeof fetchHandler>[0],
      env,
      {} as ExecutionContext,
    );
  };

  return {
    env,
    state,
    runtime,
    requestedNames,
    forwardedRequests,
    getDurableObject(): DirpeekRelayDurableObject {
      return currentDurableObject;
    },
    simulateHibernation(): DirpeekRelayDurableObject {
      currentDurableObject = createDurableObject();
      return currentDurableObject;
    },
    dispatch,
    async connectCli(secretOrOptions?: string | ConnectCliOptions) {
      const normalizedOptions: ConnectCliOptions =
        typeof secretOrOptions === "string"
          ? { secret: secretOrOptions }
          : (secretOrOptions ?? {});
      const authSecret = normalizedOptions.secret ?? secret ?? TEST_SECRET;
      const { workspace, workspaceKey, explicit } = normalizedOptions;
      const headers: Record<string, string> = {
        [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${authSecret}`,
        [HEADER_UPGRADE]: WEBSOCKET_UPGRADE_VALUE,
        ...(normalizedOptions.sessionId !== undefined
          ? { [HEADER_DIRPEEK_SESSION_ID]: normalizedOptions.sessionId }
          : {}),
        ...(normalizedOptions.reconnect === true
          ? { [HEADER_DIRPEEK_RECONNECT]: RELAY_WS_RECONNECT_HEADER_VALUE }
          : {}),
        ...(workspace !== undefined ? { [HEADER_DIRPEEK_WORKSPACE]: workspace } : {}),
        ...(workspaceKey !== undefined ? { [HEADER_DIRPEEK_WORKSPACE_KEY]: workspaceKey } : {}),
        ...(explicit
          ? { [HEADER_DIRPEEK_WORKSPACE_EXPLICIT]: RELAY_WS_WORKSPACE_EXPLICIT_HEADER_VALUE }
          : {}),
      };
      const wsRequest = new Request(`${TEST_ORIGIN}${RELAY_ROUTE_WS}`, {
        method: HTTP_METHOD_GET,
        headers,
      });
      const response = (await dispatch(
        wsRequest,
      )) as unknown as FakeUpgradeResponse;
      expect(response.status).toBe(HTTP_STATUS_SWITCHING_PROTOCOLS);
      expect(requestedNames).toContain(RELAY_DO_SINGLETON_NAME);
      const latestPair = runtime.createdPairs[runtime.createdPairs.length - ONE];
      if (latestPair === undefined) {
        throw new Error("Expected a WebSocketPair to be created");
      }
      return {
        response,
        clientSocket: latestPair[ZERO],
        serverSocket: latestPair[ONE],
      };
    },
    async sendMcp(body, options) {
      const path = options?.path ?? RELAY_ROUTE_MCP;
      const headers: Record<string, string> = {
        [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON,
        ...(options?.headers ?? {}),
      };
      if (options?.secret !== null) {
        const bearerSecret = options?.secret ?? secret ?? TEST_SECRET;
        headers[HEADER_AUTHORIZATION] = `${AUTH_BEARER_PREFIX}${bearerSecret}`;
      }

      const bodyInit =
        options?.rawBody !== undefined
          ? options.rawBody
          : JSON.stringify(body);
      const init: RequestInit & { duplex?: "half" } = {
        method: HTTP_METHOD_POST,
        headers,
        body: bodyInit as BodyInit,
        ...(options?.rawBody instanceof ReadableStream
          ? { duplex: "half" }
          : {}),
      };
      return dispatch(new Request(`${TEST_ORIGIN}${path}`, init));
    },
  };
}
