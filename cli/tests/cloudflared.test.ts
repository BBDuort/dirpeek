import type { ChildProcess, SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { HTTP_STATUS_OK, HTTP_STATUS_SERVICE_UNAVAILABLE } from "@dirpeek/shared";
import {
  CLI_EXIT_ERROR,
  PLATFORM_DARWIN,
  PLATFORM_LINUX,
  PLATFORM_WIN32,
} from "../src/cli/constants.js";
import { CliConfigError } from "../src/cli/errors.js";
import { NEWLINE_CHAR, ONE, UTF8_ENCODING, ZERO } from "../src/constants.js";
import {
  ARCH_ARM64,
  ARCH_IA32,
  ARCH_X64,
  CLOUDFLARED_ASSET_DARWIN_ARM64,
  CLOUDFLARED_ASSET_DARWIN_X64,
  CLOUDFLARED_ASSET_LINUX_ARM64,
  CLOUDFLARED_ASSET_LINUX_X64,
  CLOUDFLARED_ASSET_WIN32_IA32,
  CLOUDFLARED_ASSET_WIN32_X64,
  CLOUDFLARED_BIN_DIR_NAME,
  CLOUDFLARED_BINARY_NAME_POSIX,
  CLOUDFLARED_BINARY_NAME_WIN32,
  CLOUDFLARED_FLAG_NO_AUTOUPDATE,
  CLOUDFLARED_FLAG_URL,
  CLOUDFLARED_MANUAL_INSTALL_URL,
  CLOUDFLARED_SUBCOMMAND_TUNNEL,
  ENV_VAR_CLOUDFLARED_PATH,
} from "../src/temp/cloudflaredConstants.js";
import {
  ensureCloudflared,
  getCloudflaredReleaseAsset,
  resolveManagedCloudflaredPath,
} from "../src/temp/cloudflaredInstaller.js";
import type {
  QuickTunnelExitInfo,
  TunnelSpawnFunction,
} from "../src/temp/cloudflaredTypes.js";
import {
  buildTempMcpEndpointShape,
  buildTempMcpUrl,
  extractTryCloudflareUrl,
} from "../src/temp/tunnelOutput.js";
import { createQuickTunnelRunner } from "../src/temp/tunnelRunner.js";

const SAMPLE_TUNNEL_URL = "https://quiet-river-42.trycloudflare.com";
const SAMPLE_LOOPBACK_URL = "http://127.0.0.1:43210";
const SAMPLE_BINARY_PAYLOAD = "fake-cloudflared-binary-bytes";
const SAMPLE_ARCHIVE_PAYLOAD = "fake-tgz-archive-bytes";
const SAMPLE_TOKEN = "abcdef0123456789abcdef0123456789";
const SHORT_TIMEOUT_MS = 80;
const SHORT_SHUTDOWN_MS = 100;
const POSIX_EXEC_MASK = 0o111;

interface FakeChildProcess extends EventEmitter {
  readonly stdout: PassThrough;
  readonly stderr: PassThrough;
  killCalls: Array<NodeJS.Signals | number | undefined>;
  kill(signal?: NodeJS.Signals | number): boolean;
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(
    path.join(os.tmpdir(), "dirpeek-cloudflared-test-"),
  );
  tempDirs.push(dir);
  return dir;
}

function createFakeChildProcess(autoCloseOnKill: boolean = true): FakeChildProcess {
  const emitter = new EventEmitter() as FakeChildProcess;
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const killCalls: Array<NodeJS.Signals | number | undefined> = [];

  Object.defineProperty(emitter, "stdout", { value: stdout });
  Object.defineProperty(emitter, "stderr", { value: stderr });
  emitter.killCalls = killCalls;
  emitter.kill = (signal?: NodeJS.Signals | number): boolean => {
    killCalls.push(signal);
    if (autoCloseOnKill) {
      queueMicrotask(() => {
        emitter.emit("close", ZERO, signal ?? null);
      });
    }
    return true;
  };

  return emitter;
}

afterEach(async () => {
  while (tempDirs.length > ZERO) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("cloudflared release asset resolution", () => {
  it("maps supported platforms and architectures and rejects unsupported targets", () => {
    expect(getCloudflaredReleaseAsset(PLATFORM_WIN32, ARCH_X64)).toMatchObject({
      format: "binary",
      binaryName: CLOUDFLARED_BINARY_NAME_WIN32,
    });
    expect(getCloudflaredReleaseAsset(PLATFORM_WIN32, ARCH_X64).url).toContain(
      CLOUDFLARED_ASSET_WIN32_X64,
    );
    expect(getCloudflaredReleaseAsset(PLATFORM_WIN32, ARCH_IA32).url).toContain(
      CLOUDFLARED_ASSET_WIN32_IA32,
    );
    expect(getCloudflaredReleaseAsset(PLATFORM_LINUX, ARCH_X64).url).toContain(
      CLOUDFLARED_ASSET_LINUX_X64,
    );
    expect(getCloudflaredReleaseAsset(PLATFORM_LINUX, ARCH_ARM64).url).toContain(
      CLOUDFLARED_ASSET_LINUX_ARM64,
    );
    expect(getCloudflaredReleaseAsset(PLATFORM_DARWIN, ARCH_ARM64)).toMatchObject({
      format: "tgz",
      binaryName: CLOUDFLARED_BINARY_NAME_POSIX,
    });
    expect(getCloudflaredReleaseAsset(PLATFORM_DARWIN, ARCH_ARM64).url).toContain(
      CLOUDFLARED_ASSET_DARWIN_ARM64,
    );
    expect(getCloudflaredReleaseAsset(PLATFORM_DARWIN, ARCH_X64).url).toContain(
      CLOUDFLARED_ASSET_DARWIN_X64,
    );

    expect(() =>
      getCloudflaredReleaseAsset("freebsd" as NodeJS.Platform, ARCH_X64),
    ).toThrow(CliConfigError);
    try {
      getCloudflaredReleaseAsset("freebsd" as NodeJS.Platform, ARCH_X64);
    } catch (error) {
      expect((error as Error).message).toContain(CLOUDFLARED_MANUAL_INSTALL_URL);
      expect((error as Error).message).toContain(ENV_VAR_CLOUDFLARED_PATH);
    }
  });
});

describe("cloudflared locator priority and atomic installer", () => {
  it("follows priority: DIRPEEK_CLOUDFLARED_PATH > managed bin > PATH fallback", async () => {
    const configDir = await makeTempDir();
    const overrideBinary = path.join(configDir, "custom-cloudflared");
    await fs.writeFile(overrideBinary, "custom", UTF8_ENCODING);

    const managedPath = resolveManagedCloudflaredPath({
      configDir,
      platform: PLATFORM_LINUX,
    });
    await fs.mkdir(path.dirname(managedPath), { recursive: true });
    await fs.writeFile(managedPath, "managed", UTF8_ENCODING);

    const fromEnv = await ensureCloudflared({
      configDir,
      platform: PLATFORM_LINUX,
      arch: ARCH_X64,
      env: { [ENV_VAR_CLOUDFLARED_PATH]: overrideBinary },
      probeSystemPath: async () => true,
    });
    expect(fromEnv).toEqual({
      binaryPath: path.resolve(overrideBinary),
      source: "env",
    });

    await expect(
      ensureCloudflared({
        configDir,
        platform: PLATFORM_LINUX,
        arch: ARCH_X64,
        env: {
          [ENV_VAR_CLOUDFLARED_PATH]: path.join(configDir, "does-not-exist"),
        },
        probeSystemPath: async () => true,
      }),
    ).rejects.toBeInstanceOf(CliConfigError);

    let probeCalled = false;
    const fromManaged = await ensureCloudflared({
      configDir,
      platform: PLATFORM_LINUX,
      arch: ARCH_X64,
      env: {},
      probeSystemPath: async () => {
        probeCalled = true;
        return true;
      },
    });
    expect(fromManaged).toEqual({
      binaryPath: managedPath,
      source: "managed",
    });
    expect(probeCalled).toBe(false);

    await fs.rm(managedPath, { force: true });
    const fromPath = await ensureCloudflared({
      configDir,
      platform: PLATFORM_LINUX,
      arch: ARCH_X64,
      env: {},
      probeSystemPath: async () => true,
    });
    expect(fromPath).toEqual({
      binaryPath: CLOUDFLARED_BINARY_NAME_POSIX,
      source: "path",
    });
  });

  it("downloads raw binaries atomically and leaves zero temp files on failure", async () => {
    const configDir = await makeTempDir();
    const fetchedUrls: string[] = [];

    const installed = await ensureCloudflared({
      configDir,
      platform: PLATFORM_WIN32,
      arch: ARCH_X64,
      env: {},
      probeSystemPath: async () => false,
      fetchImpl: async (input) => {
        fetchedUrls.push(String(input));
        return new Response(SAMPLE_BINARY_PAYLOAD, { status: HTTP_STATUS_OK });
      },
    });

    const expectedWinPath = path.join(
      configDir,
      CLOUDFLARED_BIN_DIR_NAME,
      CLOUDFLARED_BINARY_NAME_WIN32,
    );
    expect(installed).toEqual({
      binaryPath: expectedWinPath,
      source: "downloaded",
    });
    expect(fetchedUrls.length).toBe(ONE);
    expect(fetchedUrls[ZERO]).toContain(CLOUDFLARED_ASSET_WIN32_X64);
    expect(await fs.readFile(expectedWinPath, UTF8_ENCODING)).toBe(
      SAMPLE_BINARY_PAYLOAD,
    );

    const failConfigDir = await makeTempDir();
    await expect(
      ensureCloudflared({
        configDir: failConfigDir,
        platform: PLATFORM_LINUX,
        arch: ARCH_X64,
        env: {},
        probeSystemPath: async () => false,
        fetchImpl: async () =>
          new Response("unavailable", {
            status: HTTP_STATUS_SERVICE_UNAVAILABLE,
          }),
      }),
    ).rejects.toBeInstanceOf(CliConfigError);

    const binDir = path.join(failConfigDir, CLOUDFLARED_BIN_DIR_NAME);
    const remainingAfterHttpError = await fs.readdir(binDir);
    expect(remainingAfterHttpError).toEqual([]);

    const streamFailDir = await makeTempDir();
    await expect(
      ensureCloudflared({
        configDir: streamFailDir,
        platform: PLATFORM_LINUX,
        arch: ARCH_X64,
        env: {},
        probeSystemPath: async () => false,
        fetchImpl: async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("partial-data"));
                controller.error(new Error("connection reset"));
              },
            }),
            { status: HTTP_STATUS_OK },
          ),
      }),
    ).rejects.toBeInstanceOf(CliConfigError);

    const remainingAfterStreamError = await fs.readdir(
      path.join(streamFailDir, CLOUDFLARED_BIN_DIR_NAME),
    );
    expect(remainingAfterStreamError).toEqual([]);
  });

  it("extracts macOS .tgz archives cleanly and removes temporary extraction files", async () => {
    const configDir = await makeTempDir();
    const extractedPaths: string[] = [];

    const installed = await ensureCloudflared({
      configDir,
      platform: PLATFORM_DARWIN,
      arch: ARCH_ARM64,
      env: {},
      probeSystemPath: async () => false,
      fetchImpl: async (input) => {
        expect(String(input)).toContain(CLOUDFLARED_ASSET_DARWIN_ARM64);
        return new Response(SAMPLE_ARCHIVE_PAYLOAD, { status: HTTP_STATUS_OK });
      },
      extractTgz: async (archivePath, extractDir, binaryName) => {
        expect(await fs.readFile(archivePath, UTF8_ENCODING)).toBe(
          SAMPLE_ARCHIVE_PAYLOAD,
        );
        const outPath = path.join(extractDir, binaryName);
        await fs.writeFile(outPath, SAMPLE_BINARY_PAYLOAD, UTF8_ENCODING);
        extractedPaths.push(outPath);
        return outPath;
      },
    });

    const expectedPath = path.join(
      configDir,
      CLOUDFLARED_BIN_DIR_NAME,
      CLOUDFLARED_BINARY_NAME_POSIX,
    );
    expect(installed).toEqual({
      binaryPath: expectedPath,
      source: "downloaded",
    });
    expect(extractedPaths.length).toBe(ONE);
    expect(await fs.readFile(expectedPath, UTF8_ENCODING)).toBe(
      SAMPLE_BINARY_PAYLOAD,
    );
    if (process.platform !== PLATFORM_WIN32) {
      const stat = await fs.stat(expectedPath);
      expect((stat.mode & POSIX_EXEC_MASK) !== ZERO).toBe(true);
    }

    const binEntries = await fs.readdir(
      path.join(configDir, CLOUDFLARED_BIN_DIR_NAME),
    );
    expect(binEntries).toEqual([CLOUDFLARED_BINARY_NAME_POSIX]);
  });
});

describe("trycloudflare.com URL extraction and Quick Tunnel runner", () => {
  it("extracts trycloudflare URLs across ANSI codes and ignores unrelated or reserved URLs", () => {
    const realisticBanner = [
      "2026-12-14T00:00:01Z INF Requesting new quick Tunnel on https://api.trycloudflare.com ...",
      "2026-12-14T00:00:02Z INF Docs: https://developers.cloudflare.com/cloudflare-one/",
      "2026-12-14T00:00:02Z INF +----------------------------------------------------------------+",
      `2026-12-14T00:00:02Z INF |  \u001b[32m${SAMPLE_TUNNEL_URL}\u001b[0m  |`,
      "2026-12-14T00:00:02Z INF +----------------------------------------------------------------+",
    ].join(NEWLINE_CHAR);

    expect(extractTryCloudflareUrl(realisticBanner)).toBe(SAMPLE_TUNNEL_URL);
    expect(extractTryCloudflareUrl(`Ready at ${SAMPLE_TUNNEL_URL}.`)).toBe(
      SAMPLE_TUNNEL_URL,
    );
    expect(
      extractTryCloudflareUrl("Only https://api.trycloudflare.com and https://trycloudflare.com"),
    ).toBeNull();
    expect(
      extractTryCloudflareUrl("https://bad-query.trycloudflare.com?token=1"),
    ).toBeNull();

    expect(buildTempMcpUrl(SAMPLE_TUNNEL_URL, SAMPLE_TOKEN)).toBe(
      `${SAMPLE_TUNNEL_URL}/mcp/${SAMPLE_TOKEN}`,
    );
    expect(buildTempMcpEndpointShape(SAMPLE_TUNNEL_URL)).toBe(
      `${SAMPLE_TUNNEL_URL}/mcp/<SESSION_TOKEN>`,
    );
  });

  it("spawns cloudflared without a shell, never passes a token, parses split stderr, and stops idempotently", async () => {
    const spawnCalls: Array<{
      readonly command: string;
      readonly args: readonly string[];
      readonly options: SpawnOptions;
    }> = [];
    const fakeChild = createFakeChildProcess(true);

    const fakeSpawn: TunnelSpawnFunction = (command, args, options) => {
      spawnCalls.push({ command, args, options });
      return fakeChild as unknown as ChildProcess;
    };

    const runner = createQuickTunnelRunner(fakeSpawn);

    await expect(
      runner({
        binaryPath: "/fake/cloudflared",
        localBaseUrl: `${SAMPLE_LOOPBACK_URL}/mcp/${SAMPLE_TOKEN}`,
      }),
    ).rejects.toBeInstanceOf(CliConfigError);
    expect(spawnCalls.length).toBe(ZERO);

    let unexpectedExitCalled = false;
    const handlePromise = runner({
      binaryPath: "/fake/cloudflared",
      localBaseUrl: SAMPLE_LOOPBACK_URL,
      onUnexpectedExit: () => {
        unexpectedExitCalled = true;
      },
    });

    fakeChild.stderr.write("INF Starting tunnel...\n");
    fakeChild.stderr.write("INF |  \u001b[36mhttps://quiet-");
    fakeChild.stderr.write("river-42.trycloudflare.com\u001b[0m  |\n");

    const handle = await handlePromise;
    expect(handle.publicUrl).toBe(SAMPLE_TUNNEL_URL);
    expect(spawnCalls.length).toBe(ONE);
    expect(spawnCalls[ZERO]?.command).toBe("/fake/cloudflared");
    expect(spawnCalls[ZERO]?.args).toEqual([
      CLOUDFLARED_SUBCOMMAND_TUNNEL,
      CLOUDFLARED_FLAG_URL,
      SAMPLE_LOOPBACK_URL,
      CLOUDFLARED_FLAG_NO_AUTOUPDATE,
    ]);
    expect(spawnCalls[ZERO]?.options.shell).toBe(false);

    await Promise.all([handle.stop(), handle.stop()]);
    expect(fakeChild.killCalls.length).toBe(ONE);
    expect(unexpectedExitCalled).toBe(false);
  });

  it("fails on startup timeout or early exit and notifies on unexpected post-start exit", async () => {
    const timeoutChild = createFakeChildProcess(true);
    const timeoutRunner = createQuickTunnelRunner(
      () => timeoutChild as unknown as ChildProcess,
    );

    const timeoutPromise = timeoutRunner({
      binaryPath: "/fake/cloudflared",
      localBaseUrl: SAMPLE_LOOPBACK_URL,
      startupTimeoutMs: SHORT_TIMEOUT_MS,
      shutdownTimeoutMs: SHORT_SHUTDOWN_MS,
    });
    timeoutChild.stderr.write("INF Still connecting...\n");
    await expect(timeoutPromise).rejects.toBeInstanceOf(CliConfigError);
    expect(timeoutChild.killCalls.length).toBe(ONE);

    const earlyExitChild = createFakeChildProcess(true);
    const earlyExitRunner = createQuickTunnelRunner(
      () => earlyExitChild as unknown as ChildProcess,
    );
    const earlyPromise = earlyExitRunner({
      binaryPath: "/fake/cloudflared",
      localBaseUrl: SAMPLE_LOOPBACK_URL,
    });
    earlyExitChild.stderr.write("ERR failed to connect to edge\n");
    earlyExitChild.emit("close", CLI_EXIT_ERROR, null);
    await expect(earlyPromise).rejects.toBeInstanceOf(CliConfigError);

    const crashChild = createFakeChildProcess(true);
    const crashRunner = createQuickTunnelRunner(
      () => crashChild as unknown as ChildProcess,
    );
    const crashEvents: QuickTunnelExitInfo[] = [];
    const crashPromise = crashRunner({
      binaryPath: "/fake/cloudflared",
      localBaseUrl: SAMPLE_LOOPBACK_URL,
      onUnexpectedExit: (info) => {
        crashEvents.push(info);
      },
    });
    crashChild.stderr.write(`${SAMPLE_TUNNEL_URL}\n`);
    const handle = await crashPromise;
    expect(handle.publicUrl).toBe(SAMPLE_TUNNEL_URL);

    crashChild.stderr.write("ERR tunnel disconnected\n");
    crashChild.emit("close", CLI_EXIT_ERROR, null);
    expect(crashEvents.length).toBe(ONE);
    expect(crashEvents[ZERO]?.exitCode).toBe(CLI_EXIT_ERROR);
    expect(crashEvents[ZERO]?.stderrTail).toContain("tunnel disconnected");
  });
});
