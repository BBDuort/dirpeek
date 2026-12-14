import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONTENT_TYPE_JSON,
  HEADER_CONTENT_TYPE,
  HTTP_STATUS_OK,
  HTTP_STATUS_UNAUTHORIZED,
  JSON_RPC_VERSION,
  MCP_METHOD_INITIALIZE,
  RELAY_MCP_PATH_PREFIX,
} from "@dirpeek/shared";
import {
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  COMMAND_PERMA,
  CONFIG_DIR_MODE,
  CONFIG_FILE_MODE,
  CONFIG_FILE_NAME,
  ENV_VAR_CONFIG,
  FILE_NOT_FOUND_CODE,
  FLAG_PORT,
  FLAG_ROTATE,
  FLAG_STICKY,
  FLAG_YES_LONG,
  PLATFORM_LINUX,
  PLATFORM_WIN32,
  SUBCOMMAND_RESET,
} from "../src/cli/constants.js";
import { resolveConfigDirPath } from "../src/cli/config.js";
import { runCli } from "../src/cli/run.js";
import {
  SERVE_CONFIG_COLLISION,
  SERVE_FILE_NAME,
  SERVE_TOKEN_LENGTH,
  SERVE_TOKEN_PATTERN,
} from "../src/cli/serveConstants.js";
import { ONE, UTF8_ENCODING } from "../src/constants.js";
import { LOCAL_MCP_HTTP_METHOD_POST } from "../src/temp/constants.js";
import { writeWorkspaceFile } from "./helpers.js";
import { captureTerminal, serveWorkspace } from "./serveHelpers.js";

const PERMISSIONS = 0o777;
const RELAY_CONFIG = JSON.stringify({
  relayUrl: "https://dirpeek-relay.test.workers.dev",
  secret: "independent-relay-secret",
});

async function check(url: string): Promise<number> {
  const response = await fetch(url, {
    method: LOCAL_MCP_HTTP_METHOD_POST,
    headers: { [HEADER_CONTENT_TYPE]: CONTENT_TYPE_JSON },
    body: JSON.stringify({ jsonrpc: JSON_RPC_VERSION, id: ONE, method: MCP_METHOD_INITIALIZE }),
  });
  await response.text();
  return response.status;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sticky serve tokens", () => {
  it("persists privately, reuses on restart and revokes the old credential across running sessions", async () => {
    const ws = await serveWorkspace();
    const directory = resolveConfigDirPath({ env: ws.env });
    const file = path.join(directory, SERVE_FILE_NAME);
    const first = await ws.start([FLAG_STICKY]);
    expect(first.output()).toContain(file);
    expect(first.output()).toContain("sticky");
    expect(await fs.readdir(directory)).toEqual([SERVE_FILE_NAME]);
    const { token } = JSON.parse(await fs.readFile(file, UTF8_ENCODING));
    expect(token).toMatch(SERVE_TOKEN_PATTERN);
    expect(token).toHaveLength(SERVE_TOKEN_LENGTH);
    expect(first.output()).not.toContain(token);
    expect(first.url).toContain(RELAY_MCP_PATH_PREFIX + token);
    if (process.platform !== PLATFORM_WIN32) {
      expect((await fs.stat(directory)).mode & PERMISSIONS).toBe(CONFIG_DIR_MODE);
      expect((await fs.stat(file)).mode & PERMISSIONS).toBe(CONFIG_FILE_MODE);
    }
    expect(await first.stop()).toBe(CLI_EXIT_OK);

    await fs.writeFile(ws.configPath, RELAY_CONFIG);
    const reused = await ws.start([FLAG_STICKY]);
    expect(reused.url).toContain(RELAY_MCP_PATH_PREFIX + token);
    expect(await check(reused.url)).toBe(HTTP_STATUS_OK);
    const rotated = await ws.start([FLAG_STICKY, FLAG_ROTATE]);
    expect(rotated.url).not.toContain(token);
    const saved = await fs.readFile(file, UTF8_ENCODING);
    expect(rotated.url).toContain(RELAY_MCP_PATH_PREFIX + JSON.parse(saved).token);
    expect(await check(rotated.url)).toBe(HTTP_STATUS_OK);
    expect(await check(reused.url)).toBe(HTTP_STATUS_UNAUTHORIZED);
    expect(await check(new URL(rotated.url).origin + RELAY_MCP_PATH_PREFIX + token)).toBe(HTTP_STATUS_UNAUTHORIZED);
    expect(await fs.readFile(ws.configPath, UTF8_ENCODING)).toBe(RELAY_CONFIG);

    const reset = await runCli([COMMAND_PERMA, SUBCOMMAND_RESET, FLAG_YES_LONG], {
      io: captureTerminal().io,
      env: ws.env,
      runWrangler: async () => ({ exitCode: CLI_EXIT_OK, stdout: "", stderr: "" }),
    });
    expect(reset).toBe(CLI_EXIT_OK);
    await expect(fs.stat(ws.configPath)).rejects.toMatchObject({ code: FILE_NOT_FOUND_CODE });
    expect(await fs.readFile(file, UTF8_ENCODING)).toBe(saved);
    expect(await check(rotated.url)).toBe(HTTP_STATUS_OK);
    await fs.unlink(file);
    expect(await check(rotated.url)).toBe(HTTP_STATUS_UNAUTHORIZED);
  });

  it("restricts the default directory and leaves pre-existing override parents alone", async () => {
    const ws = await serveWorkspace();
    const chmod = vi.spyOn(fs, "chmod");
    const options = { platform: PLATFORM_LINUX, homeDir: ws.outsideRoot, env: {} } as const;
    const dir = resolveConfigDirPath(options);
    await fs.mkdir(dir, { recursive: true });
    const owned = await ws.start([FLAG_STICKY], options);
    expect(owned.output()).toContain(dir);
    expect(chmod).toHaveBeenCalledWith(dir, CONFIG_DIR_MODE);
    const external = { ...options, env: { [ENV_VAR_CONFIG]: path.join(ws.outsideRoot, CONFIG_FILE_NAME) } };
    const custom = await ws.start([FLAG_STICKY], external);
    expect(custom.output()).toContain(path.join(ws.outsideRoot, SERVE_FILE_NAME));
    expect(chmod).not.toHaveBeenCalledWith(ws.outsideRoot, CONFIG_DIR_MODE);
  });

  it("publishes one complete token on concurrent first use", async () => {
    const { start } = await serveWorkspace();
    const [first, second] = await Promise.all([start([FLAG_STICKY]), start([FLAG_STICKY])]);
    expect(new URL(first.url).pathname).toBe(new URL(second.url).pathname);
    expect(await check(first.url)).toBe(HTTP_STATUS_OK);
    expect(await check(second.url)).toBe(HTTP_STATUS_OK);
  });

  it("revokes the previous token before trying to bind a busy port", async () => {
    const { start } = await serveWorkspace();
    const original = await start([FLAG_STICKY]);
    const { port } = new URL(original.url);
    const conflict = await start([FLAG_STICKY, FLAG_ROTATE, FLAG_PORT, port]);
    expect(await conflict.exit).toBe(CLI_EXIT_ERROR);
    expect(await check(original.url)).toBe(HTTP_STATUS_UNAUTHORIZED);
    expect(await original.stop()).toBe(CLI_EXIT_OK);
    const restarted = await start([FLAG_STICKY, FLAG_PORT, port]);
    expect(restarted.url).not.toEqual(original.url);
    expect(await check(restarted.url)).toBe(HTTP_STATUS_OK);
  });

  it("fails closed on invalid files and refuses to overwrite the relay config", async () => {
    const ws = await serveWorkspace();
    const dir = path.dirname(ws.configPath);
    const badToken = "invalid-secret";
    const file = await writeWorkspaceFile(dir, SERVE_FILE_NAME, JSON.stringify({ token: badToken }));
    for (const invalid of [JSON.stringify({ token: badToken }), badToken]) {
      await fs.writeFile(file, invalid);
      const failed = await ws.start([FLAG_STICKY]);
      expect(await failed.exit).toBe(CLI_EXIT_ERROR);
      expect(failed.errors()).not.toContain(badToken);
      expect(await fs.readFile(file, UTF8_ENCODING)).toBe(invalid);
    }
    const collision = await ws.start([FLAG_STICKY, FLAG_ROTATE], { env: { [ENV_VAR_CONFIG]: file } });
    expect(await collision.exit).toBe(CLI_EXIT_ERROR);
    expect(collision.errors()).toContain(SERVE_CONFIG_COLLISION);
    expect(await fs.readFile(file, UTF8_ENCODING)).toBe(badToken);
  });
});
