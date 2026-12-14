import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { RELAY_SECRET_ENV_VAR } from "@dirpeek/shared";
import { NEWLINE_CHAR, UTF8_ENCODING, ZERO } from "../constants.js";
import {
  buildRelayAuthHeaders,
  buildRelayHttpBaseUrl,
  buildRelayWebSocketUrl,
} from "../relay/url.js";
import {
  CLI_CONFIG_JSON_INDENT,
  CLI_SECRET_RANDOM_BYTES,
  CLI_TEMP_FILE_RANDOM_BYTES,
  CONFIG_DARWIN_APP_SUPPORT_DIR,
  CONFIG_DARWIN_LIBRARY_DIR,
  CONFIG_DIR_MODE,
  CONFIG_DIR_NAME,
  CONFIG_FILE_MODE,
  CONFIG_FILE_NAME,
  CONFIG_POSIX_DEFAULT_DIR,
  CONFIG_WIN32_APPDATA_DIR,
  CONFIG_WIN32_ROAMING_DIR,
  ENV_VAR_APPDATA,
  ENV_VAR_CONFIG,
  ENV_VAR_RELAY_URL,
  ENV_VAR_XDG_CONFIG_HOME,
  ERROR_MESSAGE_INVALID_CONFIG_JSON,
  ERROR_MESSAGE_INVALID_CONFIG_SCHEMA,
  ERROR_MESSAGE_MISSING_CONFIG,
  ERROR_MESSAGE_MISSING_RELAY_URL,
  ERROR_MESSAGE_MISSING_SECRET,
  FILE_NOT_FOUND_CODE,
  HEX_ENCODING,
  PLATFORM_DARWIN,
  PLATFORM_WIN32,
  TEMP_FILE_SUFFIX,
} from "./constants.js";
import { CliConfigError } from "./errors.js";
import { VALID_WORKER_NAME_PATTERN } from "./setupConstants.js";
import type { DirpeekConfig, ResolvedDirpeekConfig } from "./types.js";

export interface ConfigPathOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly homeDir?: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getTrimmedEnvValue(
  env: NodeJS.ProcessEnv,
  key: string,
): string | undefined {
  const raw = env[key];
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed.length > ZERO ? trimmed : undefined;
}

export function generateRelaySecret(): string {
  return crypto.randomBytes(CLI_SECRET_RANDOM_BYTES).toString(HEX_ENCODING);
}

export interface EnsureConfigDirOptions {
  readonly ownedByDirpeek?: boolean;
}

export function resolveDefaultConfigDirPath(
  options: ConfigPathOptions = {},
): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ?? os.homedir();

  if (platform === PLATFORM_WIN32) {
    const appData = getTrimmedEnvValue(env, ENV_VAR_APPDATA);
    const baseDir =
      appData ??
      path.join(homeDir, CONFIG_WIN32_APPDATA_DIR, CONFIG_WIN32_ROAMING_DIR);
    return path.join(baseDir, CONFIG_DIR_NAME);
  }

  const xdgConfigHome = getTrimmedEnvValue(env, ENV_VAR_XDG_CONFIG_HOME);
  if (xdgConfigHome !== undefined) {
    return path.join(xdgConfigHome, CONFIG_DIR_NAME);
  }

  if (platform === PLATFORM_DARWIN) {
    return path.join(
      homeDir,
      CONFIG_DARWIN_LIBRARY_DIR,
      CONFIG_DARWIN_APP_SUPPORT_DIR,
      CONFIG_DIR_NAME,
    );
  }

  return path.join(homeDir, CONFIG_POSIX_DEFAULT_DIR, CONFIG_DIR_NAME);
}

export function isOwnedConfigDir(
  configDir: string,
  options: ConfigPathOptions = {},
): boolean {
  const defaultConfigDir = resolveDefaultConfigDirPath(options);
  return path.resolve(configDir) === path.resolve(defaultConfigDir);
}

export function resolveConfigFilePath(options: ConfigPathOptions = {}): string {
  const env = options.env ?? process.env;
  const overridePath = getTrimmedEnvValue(env, ENV_VAR_CONFIG);
  if (overridePath !== undefined) {
    return path.resolve(overridePath);
  }

  return path.join(resolveDefaultConfigDirPath(options), CONFIG_FILE_NAME);
}

export function resolveConfigDirPath(options: ConfigPathOptions = {}): string {
  return path.dirname(resolveConfigFilePath(options));
}

export async function ensureConfigDir(
  configDir: string,
  platform: NodeJS.Platform = process.platform,
  options: EnsureConfigDirOptions = {},
): Promise<string> {
  const createdFirst = await fs.mkdir(configDir, {
    recursive: true,
    mode: CONFIG_DIR_MODE,
  });
  const shouldRestrictMode =
    createdFirst !== undefined || options.ownedByDirpeek === true;
  if (shouldRestrictMode && platform !== PLATFORM_WIN32) {
    await fs.chmod(configDir, CONFIG_DIR_MODE);
  }
  return configDir;
}

export interface ConfigTargetMetadata {
  readonly workerName?: string;
  readonly accountId?: string;
}

function normalizeOptionalWorkerName(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new CliConfigError(ERROR_MESSAGE_INVALID_CONFIG_SCHEMA);
  }
  const trimmed = value.trim();
  if (trimmed.length === ZERO || !VALID_WORKER_NAME_PATTERN.test(trimmed)) {
    throw new CliConfigError(ERROR_MESSAGE_INVALID_CONFIG_SCHEMA);
  }
  return trimmed;
}

function normalizeOptionalAccountId(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new CliConfigError(ERROR_MESSAGE_INVALID_CONFIG_SCHEMA);
  }
  const trimmed = value.trim().toLowerCase();
  if (trimmed.length === ZERO) {
    throw new CliConfigError(ERROR_MESSAGE_INVALID_CONFIG_SCHEMA);
  }
  return trimmed;
}

export function validateConfigValues(
  relayUrl: string,
  secret: string,
  metadata?: ConfigTargetMetadata,
): DirpeekConfig {
  const trimmedUrl = relayUrl.trim();
  const trimmedSecret = secret.trim();

  try {
    buildRelayWebSocketUrl(trimmedUrl);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : ERROR_MESSAGE_MISSING_RELAY_URL;
    throw new CliConfigError(message);
  }

  try {
    buildRelayAuthHeaders(trimmedSecret);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : ERROR_MESSAGE_MISSING_SECRET;
    throw new CliConfigError(message);
  }

  const workerName = normalizeOptionalWorkerName(metadata?.workerName);
  const accountId = normalizeOptionalAccountId(metadata?.accountId);

  return {
    relayUrl: buildRelayHttpBaseUrl(trimmedUrl),
    secret: trimmedSecret,
    ...(workerName !== undefined ? { workerName } : {}),
    ...(accountId !== undefined ? { accountId } : {}),
  };
}

export async function loadStoredConfig(
  configPath: string,
): Promise<DirpeekConfig | null> {
  let rawText: string;
  try {
    rawText = await fs.readFile(configPath, UTF8_ENCODING);
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code === FILE_NOT_FOUND_CODE) {
      return null;
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new CliConfigError(ERROR_MESSAGE_INVALID_CONFIG_JSON);
  }

  if (!isPlainRecord(parsed)) {
    throw new CliConfigError(ERROR_MESSAGE_INVALID_CONFIG_SCHEMA);
  }

  const relayUrl = parsed["relayUrl"];
  const secret = parsed["secret"];
  if (typeof relayUrl !== "string" || typeof secret !== "string") {
    throw new CliConfigError(ERROR_MESSAGE_INVALID_CONFIG_SCHEMA);
  }

  const rawWorkerName = parsed["workerName"];
  const rawAccountId = parsed["accountId"];
  const workerName = normalizeOptionalWorkerName(rawWorkerName);
  const accountId = normalizeOptionalAccountId(rawAccountId);

  return validateConfigValues(relayUrl, secret, {
    ...(workerName !== undefined ? { workerName } : {}),
    ...(accountId !== undefined ? { accountId } : {}),
  });
}

export async function saveStoredConfig(
  configPath: string,
  config: DirpeekConfig,
  platform: NodeJS.Platform = process.platform,
): Promise<DirpeekConfig> {
  const validated = validateConfigValues(config.relayUrl, config.secret, {
    ...(config.workerName !== undefined ? { workerName: config.workerName } : {}),
    ...(config.accountId !== undefined ? { accountId: config.accountId } : {}),
  });
  await ensureConfigDir(path.dirname(configPath), platform);
  await writePrivateJson(configPath, validated, platform);
  return validated;
}

export async function writePrivateJson(
  configPath: string,
  data: object,
  platform: NodeJS.Platform,
  mode: "replace" | "create" = "replace",
): Promise<void> {
  const suffix = crypto
    .randomBytes(CLI_TEMP_FILE_RANDOM_BYTES)
    .toString(HEX_ENCODING);
  const tempPath = `${configPath}.${process.pid}.${suffix}${TEMP_FILE_SUFFIX}`;
  const serialized = `${JSON.stringify(data, null, CLI_CONFIG_JSON_INDENT)}${NEWLINE_CHAR}`;

  const file = await fs.open(tempPath, "wx", CONFIG_FILE_MODE);
  try {
    try {
      await file.writeFile(serialized, UTF8_ENCODING);
      if (platform !== PLATFORM_WIN32) {
        await file.chmod(CONFIG_FILE_MODE);
      }
    } finally {
      await file.close();
    }
    if (mode === "create") {
      await fs.link(tempPath, configPath);
    } else {
      await fs.rename(tempPath, configPath);
    }
  } finally {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
  }
}

export async function resolveOptionalEffectiveConfig(
  options: ConfigPathOptions = {},
): Promise<ResolvedDirpeekConfig | null> {
  const env = options.env ?? process.env;
  const configPath = resolveConfigFilePath(options);
  const envRelayUrl = getTrimmedEnvValue(env, ENV_VAR_RELAY_URL);
  const envSecret = getTrimmedEnvValue(env, RELAY_SECRET_ENV_VAR);

  if (envRelayUrl !== undefined && envSecret !== undefined) {
    const validated = validateConfigValues(envRelayUrl, envSecret);
    return {
      ...validated,
      configPath,
    };
  }

  const stored = await loadStoredConfig(configPath);
  if (stored === null && envRelayUrl === undefined && envSecret === undefined) {
    return null;
  }

  const effectiveRelayUrl = envRelayUrl ?? stored?.relayUrl;
  const effectiveSecret = envSecret ?? stored?.secret;

  if (effectiveRelayUrl === undefined) {
    throw new CliConfigError(ERROR_MESSAGE_MISSING_RELAY_URL);
  }
  if (effectiveSecret === undefined) {
    throw new CliConfigError(ERROR_MESSAGE_MISSING_SECRET);
  }

  const isSameRelayAsStored =
    stored !== null &&
    (envRelayUrl === undefined ||
      buildRelayHttpBaseUrl(effectiveRelayUrl) === stored.relayUrl);
  const validated = validateConfigValues(
    effectiveRelayUrl,
    effectiveSecret,
    isSameRelayAsStored
      ? {
          ...(stored.workerName !== undefined
            ? { workerName: stored.workerName }
            : {}),
          ...(stored.accountId !== undefined
            ? { accountId: stored.accountId }
            : {}),
        }
      : undefined,
  );
  return {
    ...validated,
    configPath,
  };
}

export async function resolveEffectiveConfig(
  options: ConfigPathOptions = {},
): Promise<ResolvedDirpeekConfig> {
  const resolved = await resolveOptionalEffectiveConfig(options);
  if (resolved === null) {
    throw new CliConfigError(ERROR_MESSAGE_MISSING_CONFIG);
  }
  return resolved;
}
