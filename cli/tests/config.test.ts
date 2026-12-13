import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RELAY_SECRET_ENV_VAR } from "@dirpeek/shared";
import {
  ensureConfigDir,
  generateRelaySecret,
  isOwnedConfigDir,
  loadStoredConfig,
  resolveConfigFilePath,
  resolveEffectiveConfig,
  saveStoredConfig,
} from "../src/cli/config.js";
import {
  CONFIG_DIR_MODE,
  CONFIG_DIR_NAME,
  CONFIG_FILE_MODE,
  CONFIG_FILE_NAME,
  ENV_VAR_APPDATA,
  ENV_VAR_CONFIG,
  ENV_VAR_RELAY_URL,
  ENV_VAR_XDG_CONFIG_HOME,
  PLATFORM_DARWIN,
  PLATFORM_WIN32,
  TEMP_FILE_SUFFIX,
} from "../src/cli/constants.js";
import { CliConfigError } from "../src/cli/errors.js";
import { UTF8_ENCODING, ZERO } from "../src/constants.js";

const EXPECTED_SECRET_HEX_LENGTH = 64;
const POSIX_PERMISSION_MASK = 0o777;
const LINUX_PLATFORM: NodeJS.Platform = "linux";
const HEX_PATTERN = /^[0-9a-f]+$/;
const SAMPLE_RELAY_URL = "https://dirpeek-relay.example.workers.dev";
const OVERRIDE_RELAY_URL = "http://127.0.0.1:8787";
const SAMPLE_SECRET = "config-test-secret-0123456789abcdef";
const OVERRIDE_SECRET = "override-secret-fedcba9876543210";
const PASTED_MCP_TOKEN = "pasted-mcp-secret-token-never-echo";
const SAMPLE_ACCOUNT_ID = "0123456789abcdef0123456789abcdef";
const SAMPLE_WORKER_NAME = "dirpeek-relay";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dirpeek-config-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > ZERO) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("CLI sticky configuration", () => {
  it("resolves cross-platform user config paths and DIRPEEK_CONFIG override", () => {
    const override = resolveConfigFilePath({
      env: { [ENV_VAR_CONFIG]: "/custom/path/dirpeek.json" },
      platform: LINUX_PLATFORM,
      homeDir: "/home/alice",
    });
    expect(override).toBe(path.resolve("/custom/path/dirpeek.json"));

    const winWithAppData = resolveConfigFilePath({
      env: { [ENV_VAR_APPDATA]: "C:\\Users\\Alice\\AppData\\Roaming" },
      platform: PLATFORM_WIN32,
      homeDir: "C:\\Users\\Alice",
    });
    expect(winWithAppData).toBe(
      path.join(
        "C:\\Users\\Alice\\AppData\\Roaming",
        CONFIG_DIR_NAME,
        CONFIG_FILE_NAME,
      ),
    );

    const winFallback = resolveConfigFilePath({
      env: {},
      platform: PLATFORM_WIN32,
      homeDir: "C:\\Users\\Alice",
    });
    expect(winFallback).toBe(
      path.join(
        "C:\\Users\\Alice",
        "AppData",
        "Roaming",
        CONFIG_DIR_NAME,
        CONFIG_FILE_NAME,
      ),
    );

    const darwinPath = resolveConfigFilePath({
      env: {},
      platform: PLATFORM_DARWIN,
      homeDir: "/Users/alice",
    });
    expect(darwinPath).toBe(
      path.join(
        "/Users/alice",
        "Library",
        "Application Support",
        CONFIG_DIR_NAME,
        CONFIG_FILE_NAME,
      ),
    );

    const linuxXdg = resolveConfigFilePath({
      env: { [ENV_VAR_XDG_CONFIG_HOME]: "/tmp/xdg-config" },
      platform: LINUX_PLATFORM,
      homeDir: "/home/alice",
    });
    expect(linuxXdg).toBe(
      path.join("/tmp/xdg-config", CONFIG_DIR_NAME, CONFIG_FILE_NAME),
    );

    const linuxDefault = resolveConfigFilePath({
      env: {},
      platform: LINUX_PLATFORM,
      homeDir: "/home/alice",
    });
    expect(linuxDefault).toBe(
      path.join("/home/alice", ".config", CONFIG_DIR_NAME, CONFIG_FILE_NAME),
    );
  });

  it("generates distinct 32-byte random hex secrets", () => {
    const first = generateRelaySecret();
    const second = generateRelaySecret();
    expect(first.length).toBe(EXPECTED_SECRET_HEX_LENGTH);
    expect(second.length).toBe(EXPECTED_SECRET_HEX_LENGTH);
    expect(HEX_PATTERN.test(first)).toBe(true);
    expect(HEX_PATTERN.test(second)).toBe(true);
    expect(first).not.toBe(second);
  });

  it("saves and loads config atomically with validation and POSIX 0600 permissions", async () => {
    const dir = await makeTempDir();
    const configPath = path.join(dir, "nested", CONFIG_FILE_NAME);

    expect(await loadStoredConfig(configPath)).toBeNull();

    const saved = await saveStoredConfig(configPath, {
      relayUrl: `${SAMPLE_RELAY_URL}/ws/`,
      secret: `  ${SAMPLE_SECRET}  `,
    });

    expect(saved).toEqual({
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
    });

    const loaded = await loadStoredConfig(configPath);
    expect(loaded).toEqual(saved);

    const entries = await fs.readdir(path.dirname(configPath));
    expect(entries.some((name) => name.endsWith(TEMP_FILE_SUFFIX))).toBe(false);

    if (process.platform !== PLATFORM_WIN32) {
      const stat = await fs.stat(configPath);
      expect(stat.mode & POSIX_PERMISSION_MASK).toBe(CONFIG_FILE_MODE);
    }

    await expect(
      saveStoredConfig(configPath, {
        relayUrl: "https://relay.example.com/ws?secret=nope",
        secret: SAMPLE_SECRET,
      }),
    ).rejects.toBeInstanceOf(CliConfigError);

    await expect(
      saveStoredConfig(configPath, {
        relayUrl: SAMPLE_RELAY_URL,
        secret: "   ",
      }),
    ).rejects.toBeInstanceOf(CliConfigError);
  });

  it("rejects malformed JSON and invalid schema in stored config", async () => {
    const dir = await makeTempDir();
    const configPath = path.join(dir, CONFIG_FILE_NAME);

    await fs.writeFile(configPath, "{not valid json", UTF8_ENCODING);
    await expect(loadStoredConfig(configPath)).rejects.toBeInstanceOf(
      CliConfigError,
    );

    await fs.writeFile(
      configPath,
      JSON.stringify({ relayUrl: SAMPLE_RELAY_URL }),
      UTF8_ENCODING,
    );
    await expect(loadStoredConfig(configPath)).rejects.toBeInstanceOf(
      CliConfigError,
    );
  });

  it("resolves effective config with DIRPEEK_RELAY_URL and DIRPEEK_SECRET overrides", async () => {
    const dir = await makeTempDir();
    const configPath = path.join(dir, CONFIG_FILE_NAME);

    await expect(
      resolveEffectiveConfig({
        env: { [ENV_VAR_CONFIG]: configPath },
      }),
    ).rejects.toBeInstanceOf(CliConfigError);

    const envOnly = await resolveEffectiveConfig({
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_URL]: `${OVERRIDE_RELAY_URL}/`,
        [RELAY_SECRET_ENV_VAR]: OVERRIDE_SECRET,
      },
    });
    expect(envOnly).toEqual({
      relayUrl: OVERRIDE_RELAY_URL,
      secret: OVERRIDE_SECRET,
      configPath: path.resolve(configPath),
    });

    await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
    });

    const fromDisk = await resolveEffectiveConfig({
      env: { [ENV_VAR_CONFIG]: configPath },
    });
    expect(fromDisk).toEqual({
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
      configPath: path.resolve(configPath),
    });

    const partialOverride = await resolveEffectiveConfig({
      env: {
        [ENV_VAR_CONFIG]: configPath,
        [ENV_VAR_RELAY_URL]: OVERRIDE_RELAY_URL,
      },
    });
    expect(partialOverride).toEqual({
      relayUrl: OVERRIDE_RELAY_URL,
      secret: SAMPLE_SECRET,
      configPath: path.resolve(configPath),
    });
  });

  it("rejects credential-bearing /mcp/<secret> URLs without echoing the token and preserves optional target metadata", async () => {
    const dir = await makeTempDir();
    const configPath = path.join(dir, CONFIG_FILE_NAME);

    let caughtError: unknown;
    try {
      await saveStoredConfig(configPath, {
        relayUrl: `${SAMPLE_RELAY_URL}/mcp/${PASTED_MCP_TOKEN}`,
        secret: SAMPLE_SECRET,
      });
    } catch (error) {
      caughtError = error;
    }
    expect(caughtError).toBeInstanceOf(CliConfigError);
    expect((caughtError as Error).message).toContain("/mcp");
    expect((caughtError as Error).message).not.toContain(PASTED_MCP_TOKEN);

    const savedWithMetadata = await saveStoredConfig(configPath, {
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
      workerName: SAMPLE_WORKER_NAME,
      accountId: SAMPLE_ACCOUNT_ID.toUpperCase(),
    });
    expect(savedWithMetadata).toEqual({
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
      workerName: SAMPLE_WORKER_NAME,
      accountId: SAMPLE_ACCOUNT_ID,
    });
    expect(await loadStoredConfig(configPath)).toEqual(savedWithMetadata);

    await fs.writeFile(
      configPath,
      JSON.stringify({ relayUrl: SAMPLE_RELAY_URL, secret: SAMPLE_SECRET }),
      UTF8_ENCODING,
    );
    expect(await loadStoredConfig(configPath)).toEqual({
      relayUrl: SAMPLE_RELAY_URL,
      secret: SAMPLE_SECRET,
    });
  });

  it("does not chmod pre-existing parent directories outside dirpeek config dir on POSIX", async () => {
    const existingParent = await makeTempDir();
    const newNestedDir = path.join(existingParent, "newly-created-dir");
    const defaultOwnedDir = path.join(existingParent, CONFIG_DIR_NAME);
    await fs.mkdir(defaultOwnedDir, { recursive: true });

    const chmodSpy = vi.spyOn(fs, "chmod").mockResolvedValue(undefined);
    try {
      await ensureConfigDir(existingParent, LINUX_PLATFORM);
      expect(chmodSpy).not.toHaveBeenCalledWith(existingParent, CONFIG_DIR_MODE);

      const customConfigPath = path.join(existingParent, "custom-config.json");
      await saveStoredConfig(
        customConfigPath,
        { relayUrl: SAMPLE_RELAY_URL, secret: SAMPLE_SECRET },
        LINUX_PLATFORM,
      );
      expect(chmodSpy).not.toHaveBeenCalledWith(existingParent, CONFIG_DIR_MODE);

      await ensureConfigDir(newNestedDir, LINUX_PLATFORM);
      expect(chmodSpy).toHaveBeenCalledWith(newNestedDir, CONFIG_DIR_MODE);

      expect(
        isOwnedConfigDir(existingParent, {
          env: {
            [ENV_VAR_XDG_CONFIG_HOME]: existingParent,
            [ENV_VAR_CONFIG]: customConfigPath,
          },
          platform: LINUX_PLATFORM,
          homeDir: existingParent,
        }),
      ).toBe(false);
      expect(
        isOwnedConfigDir(defaultOwnedDir, {
          env: { [ENV_VAR_XDG_CONFIG_HOME]: existingParent },
          platform: LINUX_PLATFORM,
          homeDir: existingParent,
        }),
      ).toBe(true);

      await ensureConfigDir(defaultOwnedDir, LINUX_PLATFORM, {
        ownedByDirpeek: true,
      });
      expect(chmodSpy).toHaveBeenCalledWith(defaultOwnedDir, CONFIG_DIR_MODE);
    } finally {
      chmodSpy.mockRestore();
    }
  });
});
