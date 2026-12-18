import {
  HTTP_STATUS_ACCEPTED,
  HTTP_STATUS_OK,
  HTTP_STATUS_PAYLOAD_TOO_LARGE,
  HTTP_STATUS_SERVICE_UNAVAILABLE,
  HTTP_STATUS_UNAUTHORIZED,
  INTERNAL_ERROR,
  INVALID_PARAMS,
  JSON_RPC_VERSION,
  MAX_RELAY_PAYLOAD_BYTES,
  MAX_WORKSPACE_NAME_LENGTH,
  MCP_METHOD_INITIALIZE,
  MCP_METHOD_INITIALIZED_NOTIFICATION,
  MCP_METHOD_PING,
  MCP_METHOD_TOOLS_LIST,
  TOOL_ARG_WORKSPACE,
  TOOL_NAME_WORKSPACES,
  TOOL_TREE,
  WORKSPACE_OFFLINE,
} from "@dirpeek/shared";
import { describe, expect, it } from "vitest";
import { INTERNAL_RELAY_MCP_URL, ONE, ZERO } from "../src/constants.js";
import { assertSecurityHeaders, createRelayHarness } from "./helpers.js";
import { callTool, readForwarded, reply, RPC_ID } from "./workspaceFixtures.js";

async function expectToolText(response: Response, text: string, isError = false) {
  expect(response.status).toBe(HTTP_STATUS_OK);
  assertSecurityHeaders(response);
  expect(await response.json()).toEqual({
    jsonrpc: JSON_RPC_VERSION,
    id: RPC_ID,
    result: {
      content: [{ type: "text", text }],
      ...(isError ? { isError } : {}),
    },
  });
}

describe("relay workspace discovery and selection", () => {
  it("lists zero, one and several workspaces locally in case-insensitive order", async () => {
    const harness = createRelayHarness();
    const list = callTool(TOOL_NAME_WORKSPACES);
    const unauthorized = await harness.sendMcp(list, { secret: null });
    expect(unauthorized.status).toBe(HTTP_STATUS_UNAUTHORIZED);
    await expectToolText(await harness.sendMcp(list), "No workspaces are currently latched.");
    const last = await harness.connectCli({ workspace: "Zulu" });
    await expectToolText(await harness.sendMcp(list), "workspaces (1):\nZulu");
    const first = await harness.connectCli({ workspace: "alpha" });
    harness.simulateHibernation();
    await expectToolText(
      await harness.sendMcp(callTool(TOOL_NAME_WORKSPACES, {})),
      "workspaces (2):\nalpha\nZulu",
    );
    expect(first.serverSocket.sentMessages).toEqual([]);
    expect(last.serverSocket.sentMessages).toEqual([]);
  });

  it("rejects nonempty and non-object list arguments even while offline", async () => {
    const harness = createRelayHarness();
    for (const args of [null, [], false, ONE, "", { extra: true }, { workspace: "a" }]) {
      const response = await harness.sendMcp(callTool(TOOL_NAME_WORKSPACES, args));
      expect(response.status).toBe(HTTP_STATUS_OK);
      expect(await response.json()).toMatchObject({
        id: RPC_ID, error: { code: INVALID_PARAMS, message: "Invalid params" },
      });
    }
  });

  it.each([true, false])("bounds oversized discovery when the error can retain the ID (%s)", async (fits) => {
    const harness = createRelayHarness();
    await harness.connectCli({ workspace: "a".repeat(MAX_WORKSPACE_NAME_LENGTH) });
    const list = { ...callTool(TOOL_NAME_WORKSPACES), id: "" };
    const overhead = JSON.stringify(list).length + (fits ? MAX_WORKSPACE_NAME_LENGTH : ZERO);
    list.id = "x".repeat(MAX_RELAY_PAYLOAD_BYTES - overhead);
    const response = await harness.sendMcp(list);
    expect(harness.forwardedRequests.filter(({ url }) => url === INTERNAL_RELAY_MCP_URL))
      .toHaveLength(ONE);
    expect(response.status).toBe(HTTP_STATUS_PAYLOAD_TOO_LARGE);
    const body = await response.text();
    expect(new TextEncoder().encode(body).byteLength).toBeLessThanOrEqual(MAX_RELAY_PAYLOAD_BYTES);
    expect(JSON.parse(body)).toMatchObject({
      id: fits ? list.id : null, error: { code: INTERNAL_ERROR },
    });
  });

  it("accepts relay-handled notifications without suppressing explicit null IDs", async () => {
    const harness = createRelayHarness();
    const first = await harness.connectCli({ workspace: "first" });
    const second = await harness.connectCli({ workspace: "second" });
    for (const call of [
      callTool(TOOL_NAME_WORKSPACES),
      callTool(TOOL_NAME_WORKSPACES, { extra: true }),
      callTool(TOOL_TREE, { workspace: "unknown" }),
      callTool(TOOL_TREE, { workspace: "" }),
      callTool(TOOL_TREE),
      callTool(TOOL_TREE, null),
      callTool("unknown"),
    ]) {
      const notification = { ...call, id: undefined };
      const response = await harness.sendMcp(notification);
      expect(response.status).toBe(HTTP_STATUS_ACCEPTED);
      expect(await response.text()).toBe("");
      assertSecurityHeaders(response);
      const explicit = await harness.sendMcp({ ...notification, id: null });
      expect(explicit.status).toBe(HTTP_STATUS_OK);
      expect(await explicit.json()).toHaveProperty("id", null);
    }
    expect(first.serverSocket.sentMessages).toEqual([]);
    expect(second.serverSocket.sentMessages).toEqual([]);
  });

  it.each([true, false])("validates tools and selectors before routing with offline=%s", async (offline) => {
    const harness = createRelayHarness();
    if (!offline) {
      await harness.connectCli({ workspace: "one" });
      await harness.connectCli({ workspace: "two" });
    }
    for (const call of [
      callTool("unknown"),
      { ...callTool(TOOL_TREE), params: {} },
      callTool(TOOL_TREE, { workspace: null }),
      ...[null, [], false, ONE, "text"].map((args) => callTool(TOOL_TREE, args)),
    ]) {
      const response = await harness.sendMcp(call);
      expect(response.status).toBe(HTTP_STATUS_OK);
      expect(await response.json()).toMatchObject({ id: RPC_ID, error: { code: INVALID_PARAMS } });
    }
  });

  it("reports offline before resolving selectors for ordinary tools", async () => {
    const harness = createRelayHarness();
    const call = callTool(TOOL_TREE, { workspace: "app" });
    const response = await harness.sendMcp(call);
    expect(response.status).toBe(HTTP_STATUS_SERVICE_UNAVAILABLE);
    expect(await response.json()).toMatchObject({ id: RPC_ID, error: { code: WORKSPACE_OFFLINE } });
    const notification = await harness.sendMcp({ ...call, id: undefined });
    expect(notification.status).toBe(HTTP_STATUS_ACCEPTED);
    expect(await notification.text()).toBe("");
  });

  it("rejects invalid selectors and never forwards a malformed workspace to the CLI", async () => {
    const harness = createRelayHarness();
    const { serverSocket } = await harness.connectCli();
    for (const name of [null, ONE, false, [], {}, "", " ", " app", "app\n", "a/b",
      "a".repeat(MAX_WORKSPACE_NAME_LENGTH + ONE)]) {
      const response = await harness.sendMcp(callTool(TOOL_TREE, { [TOOL_ARG_WORKSPACE]: name }));
      expect(response.status).toBe(HTTP_STATUS_OK);
      expect(await response.json()).toMatchObject({ id: RPC_ID, error: { code: INVALID_PARAMS } });
    }
    expect(serverSocket.sentMessages).toHaveLength(ZERO);
  });

  it("forwards unqualified calls unchanged to a sole CLI and refuses unknown or ambiguous targets", async () => {
    const harness = createRelayHarness();
    const beta = await harness.connectCli({ workspace: "Beta" });
    const tree = callTool(TOOL_TREE, { depth: ONE });
    const pending = harness.sendMcp(tree);
    const forwarded = await readForwarded(beta.serverSocket);
    expect(forwarded.payload).toEqual(tree);
    await reply(harness, beta.serverSocket, forwarded, "only");
    expect(await (await pending).json()).toMatchObject({ result: "only" });

    const missing = callTool(TOOL_TREE, { workspace: "Missing" });
    await expectToolText(
      await harness.sendMcp(missing),
      'Workspace "Missing" is not latched. Active workspaces: Beta.',
      true,
    );
    const alpha = await harness.connectCli({ workspace: "alpha" });
    await expectToolText(
      await harness.sendMcp(tree),
      'Multiple workspaces are latched: alpha, Beta. Pass "workspace" to choose one.',
      true,
    );
    await expectToolText(
      await harness.sendMcp(missing),
      'Workspace "Missing" is not latched. Active workspaces: alpha, Beta.',
      true,
    );
    expect(alpha.serverSocket.sentMessages).toHaveLength(ZERO);
    expect(beta.serverSocket.sentMessages).toHaveLength(ONE);
  });

  it.each([
    MCP_METHOD_INITIALIZE, MCP_METHOD_INITIALIZED_NOTIFICATION, MCP_METHOD_PING,
    MCP_METHOD_TOOLS_LIST, "unknown/method",
  ])("forwards %s to the first sorted socket after wakeup", async (method) => {
    const harness = createRelayHarness();
    const beta = await harness.connectCli({ workspace: "Beta" });
    const alpha = await harness.connectCli({ workspace: "alpha" });
    harness.simulateHibernation();
    const notification = method === MCP_METHOD_INITIALIZED_NOTIFICATION;
    const request = {
      jsonrpc: JSON_RPC_VERSION,
      method,
      ...(notification ? {} : { id: RPC_ID }),
    };
    const pending = harness.sendMcp(request);
    const forwarded = await readForwarded(alpha.serverSocket);
    expect(forwarded.payload).toEqual(request);
    expect(beta.serverSocket.sentMessages).toEqual([]);
    if (!notification) {
      await reply(harness, alpha.serverSocket, forwarded, {});
    }
    expect((await pending).status).toBe(notification ? HTTP_STATUS_ACCEPTED : HTTP_STATUS_OK);
  });
});
