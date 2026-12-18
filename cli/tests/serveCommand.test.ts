import fs from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import {
  ALLOWED_TOOL_NAMES,
  AUTH_BEARER_PREFIX,
  CONTENT_TYPE_JSON,
  HEADER_AUTHORIZATION,
  HEADER_CONTENT_TYPE,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_OK,
  HTTP_STATUS_PAYLOAD_TOO_LARGE,
  HTTP_STATUS_UNAUTHORIZED,
  HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
  JSON_RPC_VERSION,
  MAX_RELAY_PAYLOAD_BYTES,
  MCP_METHOD_INITIALIZE,
  MCP_METHOD_TOOLS_CALL,
  MCP_METHOD_TOOLS_LIST,
  MCP_PROTOCOL_VERSION,
  RELAY_MCP_PATH_PREFIX,
  RELAY_ROUTE_HEALTH,
  RELAY_ROUTE_MCP,
  TOOL_READ_LINES,
  TOOL_TREE,
  type McpToolsListResult,
} from "@dirpeek/shared";
import {
  BRACKETED_PASTE_END,
  BRACKETED_PASTE_START,
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  FILE_NOT_FOUND_CODE,
  FLAG_PORT,
  FLAG_PUBLIC_URL,
  FLAG_REVEAL,
  HOTKEY_COPY_LOWER,
  HOTKEY_COPY_UPPER,
  HOTKEY_CTRL_C,
  HOTKEY_REVEAL_LOWER,
  HOTKEY_REVEAL_UPPER,
  MASKED_SECRET_DISPLAY,
  SIGNAL_SIGINT,
  SIGNAL_SIGTERM,
  STATUS_LABEL_COPY,
} from "../src/cli/constants.js";
import {
  SERVE_COPY_FAILED,
  SERVE_PORT_BUSY_CODE,
  SERVE_TOKEN_LENGTH,
  SERVE_TOKEN_PATTERN,
  SERVE_TOKEN_PLACEHOLDER,
} from "../src/cli/serveConstants.js";
import { HEX_RADIX, ONE, ZERO } from "../src/constants.js";
import {
  LOCAL_MCP_HTTP_METHOD_POST,
  LOCAL_MCP_LOOPBACK_HOST,
  LOCAL_MCP_URL_PARSE_BASE,
} from "../src/temp/constants.js";
import { writeWorkspaceFile } from "./helpers.js";
import { captureTerminal, serveWorkspace } from "./serveHelpers.js";

const PUBLIC_BASE = "https://my-box.ts.net/prefix";
const FILE_NAME = "notes.txt";
const FILE_CONTENT = "VISIBLE_ONLY_IN_RESPONSE";
const TOKEN = "d".repeat(SERVE_TOKEN_LENGTH);
const ENCODED_TOKEN = Array.from(TOKEN, (char) => `%${char.charCodeAt(ZERO).toString(HEX_RADIX)}`).join("");
const RPC_ID = ONE;
const DOUBLE_COPY_COUNT = 2;

function post(url: string, method: string, params = {}, bearer?: string): Promise<Response> {
  return fetch(url, {
    method: LOCAL_MCP_HTTP_METHOD_POST,
    headers: {
      [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON,
      ...(bearer ? { [HEADER_AUTHORIZATION]: AUTH_BEARER_PREFIX + bearer } : {}),
    },
    body: JSON.stringify({ jsonrpc: JSON_RPC_VERSION, id: RPC_ID, method, params }),
  });
}

describe("serve loopback HTTP", () => {
  it("serves only the selected workspace and the six authenticated read-only tools", async () => {
    const ws = await serveWorkspace();
    const directory = "project";
    await writeWorkspaceFile(ws.root, `${directory}/${FILE_NAME}`, FILE_CONTENT);
    await writeWorkspaceFile(ws.root, `${directory}/.env`, FILE_CONTENT);
    const session = await ws.start([directory, "--name", "Local"]);
    const { url, output, errors, io } = session;
    const { hostname, origin, port, pathname } = new URL(url);
    const token = pathname.slice(RELAY_MCP_PATH_PREFIX.length);
    expect(hostname).toBe(LOCAL_MCP_LOOPBACK_HOST);
    expect(Number(port)).toBeGreaterThan(ZERO);
    expect(token).toHaveLength(SERVE_TOKEN_LENGTH);
    expect(token).toMatch(SERVE_TOKEN_PATTERN);
    expect(output()).toContain(`${origin}${RELAY_MCP_PATH_PREFIX}${SERVE_TOKEN_PLACEHOLDER}`);
    expect(output()).toContain("ephemeral");
    expect(output()).toContain("Workspace  Local");
    expect(output()).toContain(`Tools      ${ALLOWED_TOOL_NAMES.join(", ")}`);
    const names = await post(url, MCP_METHOD_TOOLS_CALL, { name: "workspaces" });
    expect(await names.json()).toMatchObject({
      result: { content: [{ type: "text", text: "workspaces (1):\nLocal" }] },
    });
    expect(output()).toContain(`tailscale funnel ${port}`);
    expect(output()).toContain(`ngrok http ${port}`);
    expect(await (await fetch(origin + RELAY_ROUTE_HEALTH)).json()).toEqual({ ok: true });
    const dark = await fetch(`${origin}/missing`);
    expect(dark.status).toBe(HTTP_STATUS_NOT_FOUND);
    expect(await dark.text()).toBe("");
    const init = await post(url, MCP_METHOD_INITIALIZE);
    expect(await init.json()).toMatchObject({ result: { protocolVersion: MCP_PROTOCOL_VERSION } });
    const list = await post(origin + RELAY_ROUTE_MCP, MCP_METHOD_TOOLS_LIST, {}, token);
    const { result } = await list.json() as { result: McpToolsListResult };
    expect(result.tools.map((tool) => tool.name)).toEqual(ALLOWED_TOOL_NAMES);
    const read = (path: string) => post(url, MCP_METHOD_TOOLS_CALL, {
      name: TOOL_READ_LINES, arguments: { items: [{ path }] },
    });
    expect(await (await read(FILE_NAME)).text()).toContain(FILE_CONTENT);
    expect(await (await read(".env")).json()).toMatchObject({ result: { isError: true } });
    const encoded = Array.from(token, (digit) => `%${digit.charCodeAt(ZERO).toString(HEX_RADIX)}`).join("");
    await post(url, MCP_METHOD_TOOLS_CALL, {
      name: TOOL_TREE, arguments: { glob: `${token}/${encoded}` },
    });
    expect(output()).toContain(TOOL_READ_LINES);
    expect(output()).toContain(FILE_NAME);
    expect(output()).toContain(`${MASKED_SECRET_DISPLAY}/${MASKED_SECRET_DISPLAY}`);
    expect(output() + errors()).not.toContain(FILE_CONTENT);
    expect(output() + errors()).not.toContain(token);
    expect(output() + errors()).not.toContain(encoded);
    expect(io.stdin.isRaw).toBe(true);
    io.stdin.write(HOTKEY_CTRL_C);
    expect(await session.exit).toBe(CLI_EXIT_OK);
    expect(session.subscribed()).toBe(false);
    expect(io.stdin.isRaw).toBe(false);
    expect(io.stdin.isPaused()).toBe(true);
    await expect(fetch(origin + RELAY_ROUTE_HEALTH)).rejects.toThrow();
    await expect(fs.stat(ws.configPath)).rejects.toMatchObject({ code: FILE_NOT_FOUND_CODE });
  });

  it("enforces authentication, media type and payload limits", async () => {
    const { start } = await serveWorkspace();
    const { url } = await start();
    const { origin } = new URL(url);
    const mcp = origin + RELAY_ROUTE_MCP;
    for (const target of [mcp, `${mcp}/wrong`, `${url}?key=value`]) {
      expect((await post(target, MCP_METHOD_INITIALIZE)).status).toBe(HTTP_STATUS_UNAUTHORIZED);
    }
    expect((await post(url, MCP_METHOD_INITIALIZE, {}, "wrong")).status).toBe(HTTP_STATUS_UNAUTHORIZED);
    const wrongType = await fetch(url, { method: LOCAL_MCP_HTTP_METHOD_POST, body: "{}" });
    expect(wrongType.status).toBe(HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE);
    const large = await post(url, MCP_METHOD_INITIALIZE, { value: "x".repeat(MAX_RELAY_PAYLOAD_BYTES) });
    expect(large.status).toBe(HTTP_STATUS_PAYLOAD_TOO_LARGE);
  });

  it("uses the advertised prefix for copy and reveal, ignores pastes and restores the terminal", async () => {
    const { start } = await serveWorkspace();
    const session = await start([FLAG_PUBLIC_URL, `${PUBLIC_BASE}///`], { generateSecret: () => TOKEN });
    const { output, io, url, urls, stop } = session;
    expect(url).toBe(PUBLIC_BASE + RELAY_MCP_PATH_PREFIX + TOKEN);
    expect(output()).toContain(PUBLIC_BASE + RELAY_MCP_PATH_PREFIX + SERVE_TOKEN_PLACEHOLDER);
    expect(output()).toContain(LOCAL_MCP_URL_PARSE_BASE);
    const { stdin } = io;
    for (const text of ["cr", BRACKETED_PASTE_START, HOTKEY_REVEAL_UPPER, HOTKEY_COPY_LOWER, BRACKETED_PASTE_END]) {
      stdin.write(text);
    }
    expect(urls).toEqual([url]);
    for (const key of [HOTKEY_COPY_UPPER, HOTKEY_COPY_LOWER]) {
      stdin.write(key);
    }
    await vi.waitFor(() => expect(output().split(STATUS_LABEL_COPY).length - ONE).toBe(DOUBLE_COPY_COUNT));
    expect(output().split(STATUS_LABEL_COPY).at(-ONE)).toContain(PUBLIC_BASE + RELAY_MCP_PATH_PREFIX + SERVE_TOKEN_PLACEHOLDER);
    expect(urls).toEqual([url, url, url]);
    expect(output()).not.toContain(TOKEN);
    stdin.write(HOTKEY_REVEAL_LOWER);
    stdin.write(HOTKEY_REVEAL_UPPER);
    expect(output().split(url).length - ONE).toBe(DOUBLE_COPY_COUNT);
    const exit = stop(SIGNAL_SIGINT);
    void stop(SIGNAL_SIGTERM);
    expect(await exit).toBe(CLI_EXIT_OK);
    expect(stdin.isRaw).toBe(false);
    expect(stdin.isPaused()).toBe(true);
    expect(stdin.listenerCount("data")).toBe(ZERO);
  });

  it("reuses a fixed port with a fresh token and reports conflicts without a secret", async () => {
    const { start } = await serveWorkspace();
    const first = await start();
    const { port, origin } = new URL(first.url);
    expect(await first.stop()).toBe(CLI_EXIT_OK);
    const second = await start([FLAG_PORT, port, FLAG_REVEAL]);
    expect(new URL(second.url).origin).toBe(origin);
    expect(second.url).not.toBe(first.url);
    expect(second.output()).toContain(second.url);
    expect((await post(first.url, MCP_METHOD_INITIALIZE)).status).toBe(HTTP_STATUS_UNAUTHORIZED);
    expect((await post(second.url, MCP_METHOD_INITIALIZE)).status).toBe(HTTP_STATUS_OK);
    const conflict = await start([`${FLAG_PORT}=${port}`], { generateSecret: () => TOKEN });
    expect(await conflict.exit).toBe(CLI_EXIT_ERROR);
    expect(conflict.errors()).toContain(SERVE_PORT_BUSY_CODE);
    expect(conflict.errors()).toContain(FLAG_PORT);
    expect(conflict.errors()).not.toContain(TOKEN);
    expect(conflict.urls).toEqual([]);
  });

  it("keeps serving if clipboard access throws and masks failures during terminal setup", async () => {
    const { start } = await serveWorkspace();
    const failure = () => { throw new Error(`${TOKEN} ${ENCODED_TOKEN}`); };
    const fallback = await start([], { generateSecret: () => TOKEN, copyToClipboard: failure });
    expect(fallback.output()).toContain(SERVE_COPY_FAILED);
    expect(fallback.output() + fallback.errors()).not.toContain(TOKEN);
    expect(await fallback.stop()).toBe(CLI_EXIT_OK);
    const failed = await start([], { generateSecret: () => TOKEN, registerSignalHandlers: failure });
    expect(await failed.exit).toBe(CLI_EXIT_ERROR);
    expect(failed.errors()).toContain(MASKED_SECRET_DISPLAY);
    expect(failed.errors()).not.toContain(TOKEN);
    expect(failed.errors()).not.toContain(ENCODED_TOKEN);
  });

  it("releases raw mode and the listener if terminal startup fails", async () => {
    const { start } = await serveWorkspace();
    const { io, errors } = captureTerminal();
    vi.spyOn(io.stdin, "resume").mockImplementation(() => {
      throw new Error(ENCODED_TOKEN);
    });
    const failed = await start([], { io, generateSecret: () => TOKEN });
    expect(await failed.exit).toBe(CLI_EXIT_ERROR);
    expect(errors()).toContain(MASKED_SECRET_DISPLAY);
    expect(io.stdin.listenerCount("data")).toBe(ZERO);
    expect(io.stdin.isRaw).toBe(false);
    expect(io.stdin.isPaused()).toBe(true);
    expect(failed.subscribed()).toBe(false);
  });

  it("handles SIGTERM while the startup clipboard call is pending", async () => {
    const { start } = await serveWorkspace();
    let signal: ((value: NodeJS.Signals) => void) | undefined;
    const session = await start([], {
      registerSignalHandlers: (handler) => {
        signal = handler;
        return () => { signal = undefined; };
      },
      copyToClipboard: async () => {
        signal?.(SIGNAL_SIGTERM);
        return new Promise(() => undefined);
      },
    });
    expect(await session.exit).toBe(CLI_EXIT_OK);
    expect(signal).toBeUndefined();
    expect(session.io.stdin.isRaw).toBe(false);
    expect(session.io.stdin.isPaused()).toBe(true);
  });
});
