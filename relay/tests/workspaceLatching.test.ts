import {
  AUTH_BEARER_PREFIX,
  DEFAULT_WORKSPACE_NAME,
  HEADER_AUTHORIZATION,
  HEADER_DIRPEEK_ASSIGNED_WORKSPACE,
  HEADER_DIRPEEK_WORKSPACE,
  HEADER_DIRPEEK_WORKSPACE_KEY,
  HEADER_UPGRADE,
  HTTP_STATUS_BAD_REQUEST,
  MAX_WORKSPACE_KEY_LENGTH,
  MAX_WORKSPACE_NAME_LENGTH,
  RELAY_ROUTE_WS,
  RELAY_WS_TAG_CLI,
  WEBSOCKET_UPGRADE_VALUE,
  WS_CLOSE_REASON_REPLACED,
  WS_CLOSE_REASON_WORKSPACE_NAME_CONFLICT,
  WS_CLOSE_REPLACED_BY_NEW_SESSION,
  WS_CLOSE_WORKSPACE_NAME_CONFLICT,
} from "@dirpeek/shared";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  MAX_SUPERSEDED_SESSIONS,
  ONE,
  SUPERSEDED_SESSION_TTL_MS,
  WS_CLOSE_ABNORMAL,
  ZERO,
} from "../src/constants.js";
import { SupersededSessions } from "../src/supersededSessions.js";
import {
  assertSecurityHeaders,
  createRelayHarness,
  TEST_ORIGIN,
  TEST_SECRET,
} from "./helpers.js";
import { KEY_A, KEY_B, KEY_C } from "./workspaceFixtures.js";

const REPLACED = {
  code: WS_CLOSE_REPLACED_BY_NEW_SESSION,
  reason: WS_CLOSE_REASON_REPLACED,
};
const CONFLICT = {
  code: WS_CLOSE_WORKSPACE_NAME_CONFLICT,
  reason: WS_CLOSE_REASON_WORKSPACE_NAME_CONFLICT,
};
const APP = { workspace: "app", workspaceKey: KEY_A, sessionId: "first" };
const OTHER = { workspace: "Other", workspaceKey: KEY_B, sessionId: "second" };

describe("workspace assignment and reconnect ownership", () => {
  it("assigns unique names across case variants and reuses a folder's suffix", async () => {
    const harness = createRelayHarness();
    const first = await harness.connectCli(APP);
    const second = await harness.connectCli({ workspace: "APP", workspaceKey: KEY_B });
    const third = await harness.connectCli({ workspace: "app", workspaceKey: KEY_C });
    const assigned = [first, second, third].map(({ response }) =>
      response.headers.get(HEADER_DIRPEEK_ASSIGNED_WORKSPACE),
    );
    expect(assigned).toEqual(["app", "APP-2", "app-3"]);
    expect(second.serverSocket.deserializeAttachment()).toEqual({
      sessionId: expect.any(String),
      workspace: "APP-2",
      workspaceKey: KEY_B,
      explicit: false,
    });
    expect(second.response.headers.has(HEADER_DIRPEEK_WORKSPACE_KEY)).toBe(false);
    harness.simulateHibernation();
    const again = await harness.connectCli({ workspace: "app", workspaceKey: KEY_B });
    expect(again.response.headers.get(HEADER_DIRPEEK_ASSIGNED_WORKSPACE)).toBe("app-2");
    expect(second.serverSocket.closeCalls).toEqual([REPLACED]);
    expect(first.serverSocket.closeCalls).toEqual([]);
    expect(third.serverSocket.closeCalls).toEqual([]);
  });

  it("reserves room for suffixes and checks the truncated candidate for collisions", async () => {
    const harness = createRelayHarness();
    const workspace = "a".repeat(MAX_WORKSPACE_NAME_LENGTH);
    const prefix = workspace.slice(ZERO, MAX_WORKSPACE_NAME_LENGTH - "-2".length);
    await harness.connectCli({ workspace });
    await harness.connectCli({ workspace: prefix + "-2" });
    const next = await harness.connectCli({ workspace });
    expect(next.response.headers.get(HEADER_DIRPEEK_ASSIGNED_WORKSPACE)).toBe(prefix + "-3");
  });

  it("rejects explicit conflicts before displacing either folder, then permits a free rename", async () => {
    const harness = createRelayHarness();
    const original = await harness.connectCli(APP);
    const other = await harness.connectCli(OTHER);
    for (const workspaceKey of [KEY_A, KEY_C]) {
      const denied = await harness.connectCli({ workspace: "OTHER", workspaceKey, explicit: true });
      expect(denied.serverSocket.closeCalls).toEqual([CONFLICT]);
      expect(denied.response.headers.has(HEADER_DIRPEEK_ASSIGNED_WORKSPACE)).toBe(false);
      assertSecurityHeaders(denied.response);
    }
    expect(original.serverSocket.closeCalls).toEqual([]);
    expect(other.serverSocket.closeCalls).toEqual([]);
    const rename = { ...APP, workspace: "Renamed", sessionId: "new", explicit: true };
    const updated = await harness.connectCli(rename);
    expect(updated.serverSocket.deserializeAttachment()).toEqual(rename);
    expect(updated.response.headers.get(HEADER_DIRPEEK_ASSIGNED_WORKSPACE)).toBe(rename.workspace);
    expect(original.serverSocket.closeCalls).toEqual([REPLACED]);
    expect(harness.state.getWebSockets(RELAY_WS_TAG_CLI)).toEqual([
      other.serverSocket, updated.serverSocket,
    ]);
  });

  it("isolates stale reconnects after a rename and a hibernation wakeup", async () => {
    const harness = createRelayHarness();
    harness.state.keepClosedSocketsInList = true;
    await harness.connectCli(APP);
    const other = await harness.connectCli(OTHER);
    const latest = { ...APP, workspace: "renamed", sessionId: "latest" };
    const owner = await harness.connectCli(latest);
    harness.simulateHibernation();
    for (const stale of [
      APP,
      { ...APP, workspace: "RENAMED" },
      { ...latest, workspaceKey: KEY_B },
    ]) {
      const denied = await harness.connectCli({ ...stale, reconnect: true });
      expect(denied.serverSocket.closeCalls).toEqual([REPLACED]);
    }
    expect(owner.serverSocket.closeCalls).toEqual([]);
    const resumed = await harness.connectCli({ ...latest, workspace: OTHER.workspace, reconnect: true });
    expect(resumed.response.headers.get(HEADER_DIRPEEK_ASSIGNED_WORKSPACE)).toBe(latest.workspace);
    expect(owner.serverSocket.closeCalls).toEqual([REPLACED]);
    expect(resumed.serverSocket.closeCalls).toEqual([]);
    expect(other.serverSocket.closeCalls).toEqual([]);
  });

  it.each([true, false])("handles a reclaimed name after a drop with explicit=%s", async (explicit) => {
    const harness = createRelayHarness();
    const original = await harness.connectCli({ ...APP, explicit });
    await harness.getDurableObject().webSocketClose(
      original.serverSocket as unknown as WebSocket, WS_CLOSE_ABNORMAL, "", false,
    );
    const other = await harness.connectCli({ ...OTHER, workspace: "APP" });
    const retry = await harness.connectCli({ ...APP, explicit, reconnect: true });
    expect(other.serverSocket.closeCalls).toEqual([]);
    expect(retry.serverSocket.closeCalls).toEqual(explicit ? [CONFLICT] : []);
    expect(retry.response.headers.get(HEADER_DIRPEEK_ASSIGNED_WORKSPACE))
      .toBe(explicit ? null : "app-2");
  });

  it.each(["expiry", "hibernation"])("rejects a displaced retry after disconnect until %s", async (reset) => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const harness = createRelayHarness();
    await harness.connectCli(APP);
    const latest = { ...APP, sessionId: "new-owner" };
    const replacement = await harness.connectCli(latest);
    replacement.serverSocket.close();
    for (const reconnect of [true, false]) {
      const stale = await harness.connectCli({ ...APP, reconnect });
      expect(stale.serverSocket.closeCalls).toEqual([REPLACED]);
    }
    const resumed = await harness.connectCli({ ...latest, reconnect: true });
    expect(resumed.serverSocket.closeCalls).toEqual([]);
    resumed.serverSocket.close();
    if (reset === "expiry") {
      vi.advanceTimersByTime(SUPERSEDED_SESSION_TTL_MS);
    } else {
      harness.simulateHibernation();
    }
    const retry = await harness.connectCli({ ...APP, reconnect: true });
    expect(retry.serverSocket.closeCalls).toEqual([]);
  });

  it("evicts the oldest superseded key at capacity", () => {
    const superseded = new SupersededSessions();
    superseded.remember(KEY_A, APP.sessionId);
    for (let index = ZERO; index < MAX_SUPERSEDED_SESSIONS; index += ONE) {
      superseded.remember(String(index), OTHER.sessionId);
    }
    expect(superseded.has(KEY_A, APP.sessionId)).toBe(false);
    expect(superseded.has(String(ZERO), OTHER.sessionId)).toBe(true);
  });

  it("recovers an unowned name while an unrelated workspace is live", async () => {
    const harness = createRelayHarness();
    const other = await harness.connectCli(OTHER);
    const reconnect = await harness.connectCli({ ...APP, reconnect: true });
    expect(reconnect.serverSocket.closeCalls).toEqual([]);
    expect(other.serverSocket.closeCalls).toEqual([]);
  });

  it("upgrades a legacy session-only attachment and ignores stray headers without a name", async () => {
    const harness = createRelayHarness();
    const legacy = await harness.connectCli();
    legacy.serverSocket.serializeAttachment({ sessionId: "old" });
    const other = await harness.connectCli(OTHER);
    harness.simulateHibernation();
    const next = await harness.connectCli({ sessionId: "new", explicit: true, workspaceKey: KEY_B });
    expect(next.response.headers.get(HEADER_DIRPEEK_ASSIGNED_WORKSPACE)).toBe(DEFAULT_WORKSPACE_NAME);
    expect(next.serverSocket.deserializeAttachment()).toEqual({
      sessionId: "new", workspace: DEFAULT_WORKSPACE_NAME, workspaceKey: null, explicit: false,
    });
    expect(legacy.serverSocket.closeCalls).toEqual([REPLACED]);
    expect(other.serverSocket.closeCalls).toEqual([]);
  });

  it.each([true, false])("protects a named default from legacy latches with explicit=%s", async (explicit) => {
    const harness = createRelayHarness();
    const named = await harness.connectCli({ workspace: "Default", explicit });
    const legacy = await harness.connectCli({ sessionId: "legacy" });
    expect(legacy.response.headers.get(HEADER_DIRPEEK_ASSIGNED_WORKSPACE)).toBe("default-2");
    harness.simulateHibernation();
    const resumed = await harness.connectCli({ sessionId: "legacy", reconnect: true });
    expect(legacy.serverSocket.closeCalls).toEqual([REPLACED]);
    expect(resumed.response.headers.get(HEADER_DIRPEEK_ASSIGNED_WORKSPACE)).toBe("default-2");
    const fresh = await harness.connectCli();
    expect(resumed.serverSocket.closeCalls).toEqual([REPLACED]);
    expect(fresh.response.headers.get(HEADER_DIRPEEK_ASSIGNED_WORKSPACE)).toBe("default-2");
    expect(named.serverSocket.closeCalls).toEqual([]);
  });

  it("rejects malformed headers without accepting sockets or echoing paths", async () => {
    const harness = createRelayHarness();
    for (const [workspace, key] of [
      ["", KEY_A],
      ["bad name", KEY_A],
      ["a".repeat(MAX_WORKSPACE_NAME_LENGTH + ONE), KEY_A],
      ["app", "C:/local/folder"],
      ["app", "a".repeat(MAX_WORKSPACE_KEY_LENGTH + ONE)],
    ] as const) {
      const response = await harness.dispatch(new Request(TEST_ORIGIN + RELAY_ROUTE_WS, {
        headers: {
          [HEADER_AUTHORIZATION]: AUTH_BEARER_PREFIX + TEST_SECRET,
          [HEADER_UPGRADE]: WEBSOCKET_UPGRADE_VALUE,
          [HEADER_DIRPEEK_WORKSPACE]: workspace,
          [HEADER_DIRPEEK_WORKSPACE_KEY]: key,
        },
      }));
      expect(response.status).toBe(HTTP_STATUS_BAD_REQUEST);
      assertSecurityHeaders(response);
      expect(await response.text()).toBe("");
    }
    expect(harness.runtime.createdPairs).toHaveLength(ZERO);
  });
});
