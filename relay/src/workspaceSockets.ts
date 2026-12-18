import {
  DEFAULT_WORKSPACE_NAME,
  HEADER_DIRPEEK_SESSION_ID,
  HEADER_DIRPEEK_WORKSPACE,
  HEADER_DIRPEEK_WORKSPACE_EXPLICIT,
  HEADER_DIRPEEK_WORKSPACE_KEY,
  MAX_WORKSPACE_KEY_LENGTH,
  normalizeWorkspaceLookupKey,
  RELAY_WS_MAX_SESSION_ID_LENGTH,
  RELAY_WS_TAG_CLI,
  RELAY_WS_WORKSPACE_EXPLICIT_HEADER_VALUE,
  validateWorkspaceName,
  type RelayWorkspaceAttachment,
} from "@dirpeek/shared";
import { WS_READY_STATE_OPEN, ZERO } from "./constants.js";
import type { RelayDurableObjectState, RelayWebSocket } from "./types.js";

interface RestoredWorkspace extends RelayWorkspaceAttachment {
  readonly sessionOnly?: boolean;
}

export interface WorkspaceSocket<TSocket> extends RestoredWorkspace {
  readonly socket: TSocket;
}

function validSessionId(value: unknown): value is string {
  return typeof value === "string" &&
    value.length > ZERO && value.length <= RELAY_WS_MAX_SESSION_ID_LENGTH;
}

function validWorkspaceKey(value: unknown): value is string | null {
  return value === null || (
    typeof value === "string" &&
    value.length <= MAX_WORKSPACE_KEY_LENGTH &&
    /^[A-Za-z0-9_-]+$/.test(value)
  );
}

function legacyWorkspace(sessionId: string): RelayWorkspaceAttachment {
  return {
    sessionId,
    workspace: DEFAULT_WORKSPACE_NAME,
    workspaceKey: null,
    explicit: false,
  };
}

export function readWorkspaceHeaders(
  headers: Headers,
  createSessionId: () => string,
): RelayWorkspaceAttachment | null {
  const rawId = headers.get(HEADER_DIRPEEK_SESSION_ID)?.trim();
  const sessionId = validSessionId(rawId) ? rawId : createSessionId();
  const workspace = headers.get(HEADER_DIRPEEK_WORKSPACE);
  if (workspace === null) {
    return legacyWorkspace(sessionId);
  }
  const workspaceKey = headers.get(HEADER_DIRPEEK_WORKSPACE_KEY);
  if (!validateWorkspaceName(workspace) || !validWorkspaceKey(workspaceKey)) {
    return null;
  }
  const explicit = headers.get(HEADER_DIRPEEK_WORKSPACE_EXPLICIT) ===
    RELAY_WS_WORKSPACE_EXPLICIT_HEADER_VALUE;
  return { sessionId, workspace, workspaceKey, explicit };
}

function readAttachment(socket: RelayWebSocket): RestoredWorkspace | null {
  let raw: unknown;
  try {
    raw = socket.deserializeAttachment();
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const { sessionId, workspace, workspaceKey, explicit } = raw as Record<string, unknown>;
  if (!validSessionId(sessionId)) {
    return null;
  }
  if (workspace === undefined && workspaceKey === undefined && explicit === undefined) {
    return { ...legacyWorkspace(sessionId), sessionOnly: true };
  }
  if (
    !validateWorkspaceName(workspace) ||
    !validWorkspaceKey(workspaceKey) ||
    typeof explicit !== "boolean"
  ) {
    return null;
  }
  return { sessionId, workspace, workspaceKey, explicit };
}

export function activeWorkspaces<TSocket extends RelayWebSocket>(
  ctx: RelayDurableObjectState<TSocket>,
  closedSockets: WeakSet<TSocket>,
): Map<string, WorkspaceSocket<TSocket>> {
  const active = new Map<string, WorkspaceSocket<TSocket>>();
  for (const socket of ctx.getWebSockets(RELAY_WS_TAG_CLI)) {
    if (closedSockets.has(socket) || socket.readyState !== WS_READY_STATE_OPEN) {
      continue;
    }
    const attachment = readAttachment(socket);
    if (attachment !== null) {
      active.set(normalizeWorkspaceLookupKey(attachment.workspace), { ...attachment, socket });
    }
  }
  return active;
}
