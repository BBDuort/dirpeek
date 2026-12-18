import {
  MAX_WORKSPACE_NAME_LENGTH,
  normalizeWorkspaceLookupKey,
  WS_CLOSE_REASON_REPLACED,
  WS_CLOSE_REASON_WORKSPACE_NAME_CONFLICT,
  WS_CLOSE_REPLACED_BY_NEW_SESSION,
  WS_CLOSE_WORKSPACE_NAME_CONFLICT,
  type RelayWorkspaceAttachment,
} from "@dirpeek/shared";
import { FIRST_WORKSPACE_SUFFIX, ONE, ZERO } from "./constants.js";
import type { SupersededSessions } from "./supersededSessions.js";
import type { WorkspaceSocket } from "./workspaceSockets.js";

type WorkspaceAssignment<TSocket> =
  | { readonly accepted: true; readonly workspace: string; readonly replace?: WorkspaceSocket<TSocket> }
  | { readonly accepted: false; readonly code: number; readonly reason: string };

export function assignWorkspace<TSocket>(
  active: ReadonlyMap<string, WorkspaceSocket<TSocket>>,
  incoming: RelayWorkspaceAttachment,
  reconnect: boolean,
  superseded: SupersededSessions,
  legacySockets?: ReadonlySet<TSocket>,
): WorkspaceAssignment<TSocket> {
  const { workspace, workspaceKey, sessionId, explicit } = incoming;
  const lookup = normalizeWorkspaceLookupKey(workspace);
  const named = active.get(lookup);
  let previous: WorkspaceSocket<TSocket> | undefined;
  for (const entry of active.values()) {
    if (
      (workspaceKey !== null && entry.workspaceKey === workspaceKey) ||
      (legacySockets && (entry.sessionOnly || legacySockets.has(entry.socket)))
    ) {
      previous = entry;
      break;
    }
  }
  const owner = workspaceKey === null && !legacySockets ? named : previous;
  if (
    (workspaceKey !== null && superseded.has(workspaceKey, sessionId)) ||
    (reconnect && owner && (owner.sessionId !== sessionId || owner.workspaceKey !== workspaceKey))
  ) {
    return {
      accepted: false,
      code: WS_CLOSE_REPLACED_BY_NEW_SESSION,
      reason: WS_CLOSE_REASON_REPLACED,
    };
  }
  if (reconnect && owner) {
    return { accepted: true, workspace: owner.workspace, replace: owner };
  }

  if (!named || named === previous) {
    return { accepted: true, workspace, replace: previous };
  }
  if (explicit) {
    return {
      accepted: false,
      code: WS_CLOSE_WORKSPACE_NAME_CONFLICT,
      reason: WS_CLOSE_REASON_WORKSPACE_NAME_CONFLICT,
    };
  }

  for (let index = FIRST_WORKSPACE_SUFFIX; ; index += ONE) {
    const suffix = `-${index}`;
    const candidate = workspace.slice(ZERO, MAX_WORKSPACE_NAME_LENGTH - suffix.length) + suffix;
    const existing = active.get(normalizeWorkspaceLookupKey(candidate));
    if (!existing || existing === previous) {
      return { accepted: true, workspace: candidate, replace: previous };
    }
  }
}
