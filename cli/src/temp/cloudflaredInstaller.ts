import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ensureConfigDir,
  isOwnedConfigDir,
  resolveConfigDirPath,
} from "../cli/config.js";
import {
  CLI_EXIT_OK,
  CLI_TEMP_FILE_RANDOM_BYTES,
  HEX_ENCODING,
  PLATFORM_DARWIN,
  PLATFORM_LINUX,
  PLATFORM_WIN32,
  TEMP_FILE_SUFFIX,
} from "../cli/constants.js";
import { CliConfigError } from "../cli/errors.js";
import {
  HTTP_METHOD_GET,
  STDIO_IGNORE,
  STDIO_PIPE,
} from "../cli/setupConstants.js";
import { POSIX_SEPARATOR, UTF8_ENCODING, ZERO } from "../constants.js";
import {
  ARCH_ARM64,
  ARCH_IA32,
  ARCH_X64,
  CLOUDFLARED_ARCHIVE_TEMP_SUFFIX,
  CLOUDFLARED_ASSET_DARWIN_ARM64,
  CLOUDFLARED_ASSET_DARWIN_X64,
  CLOUDFLARED_ASSET_LINUX_ARM64,
  CLOUDFLARED_ASSET_LINUX_X64,
  CLOUDFLARED_ASSET_WIN32_IA32,
  CLOUDFLARED_ASSET_WIN32_X64,
  CLOUDFLARED_BIN_DIR_NAME,
  CLOUDFLARED_BINARY_NAME_POSIX,
  CLOUDFLARED_BINARY_NAME_WIN32,
  CLOUDFLARED_DOWNLOAD_TIMEOUT_MS,
  CLOUDFLARED_EXECUTABLE_MODE,
  CLOUDFLARED_EXTRACT_DIR_PREFIX,
  CLOUDFLARED_EXTRACT_TIMEOUT_MS,
  CLOUDFLARED_MANUAL_INSTALL_URL,
  CLOUDFLARED_MAX_BINARY_BYTES,
  CLOUDFLARED_PROBE_TIMEOUT_MS,
  CLOUDFLARED_RELEASE_BASE_URL,
  CLOUDFLARED_VERSION_FLAG,
  ENV_VAR_CLOUDFLARED_PATH,
  ERROR_MESSAGE_CLOUDFLARED_DOWNLOAD_TOO_LARGE,
  ERROR_MESSAGE_CLOUDFLARED_EMPTY_DOWNLOAD,
  ERROR_MESSAGE_CLOUDFLARED_EXTRACT_FAILED,
  ERROR_MESSAGE_CLOUDFLARED_UPDATE_WITH_ENV_OVERRIDE,
  FETCH_REDIRECT_FOLLOW,
  SIGNAL_SIGKILL,
  TAR_COMMAND,
  TAR_FLAG_DIRECTORY,
  TAR_FLAG_EXTRACT_GZIP_FILE,
} from "./cloudflaredConstants.js";
import type {
  CloudflaredReleaseAsset,
  EnsureCloudflaredOptions,
  ResolvedCloudflared,
} from "./cloudflaredTypes.js";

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

async function isExistingFile(filePath: string): Promise<boolean> {
  try {
    const stats = await fs.stat(filePath);
    return stats.isFile();
  } catch {
    return false;
  }
}

function buildManualInstallHint(): string {
  return `Install cloudflared manually from ${CLOUDFLARED_MANUAL_INSTALL_URL} or set ${ENV_VAR_CLOUDFLARED_PATH} to an existing binary.`;
}

export function getCloudflaredBinaryName(
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === PLATFORM_WIN32
    ? CLOUDFLARED_BINARY_NAME_WIN32
    : CLOUDFLARED_BINARY_NAME_POSIX;
}

export function resolveManagedCloudflaredPath(options: {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly homeDir?: string;
  readonly configDir?: string;
} = {}): string {
  const platform = options.platform ?? process.platform;
  const configDir =
    options.configDir ??
    resolveConfigDirPath({
      ...(options.env !== undefined ? { env: options.env } : {}),
      platform,
      ...(options.homeDir !== undefined ? { homeDir: options.homeDir } : {}),
    });
  return path.join(
    configDir,
    CLOUDFLARED_BIN_DIR_NAME,
    getCloudflaredBinaryName(platform),
  );
}

export function getCloudflaredReleaseAsset(
  platform: NodeJS.Platform,
  arch: NodeJS.Architecture,
): CloudflaredReleaseAsset {
  const binaryName = getCloudflaredBinaryName(platform);

  if (platform === PLATFORM_WIN32) {
    if (arch === ARCH_X64) {
      return {
        url: `${CLOUDFLARED_RELEASE_BASE_URL}${POSIX_SEPARATOR}${CLOUDFLARED_ASSET_WIN32_X64}`,
        format: "binary",
        binaryName,
      };
    }
    if (arch === ARCH_IA32) {
      return {
        url: `${CLOUDFLARED_RELEASE_BASE_URL}${POSIX_SEPARATOR}${CLOUDFLARED_ASSET_WIN32_IA32}`,
        format: "binary",
        binaryName,
      };
    }
  }

  if (platform === PLATFORM_LINUX) {
    if (arch === ARCH_X64) {
      return {
        url: `${CLOUDFLARED_RELEASE_BASE_URL}${POSIX_SEPARATOR}${CLOUDFLARED_ASSET_LINUX_X64}`,
        format: "binary",
        binaryName,
      };
    }
    if (arch === ARCH_ARM64) {
      return {
        url: `${CLOUDFLARED_RELEASE_BASE_URL}${POSIX_SEPARATOR}${CLOUDFLARED_ASSET_LINUX_ARM64}`,
        format: "binary",
        binaryName,
      };
    }
  }

  if (platform === PLATFORM_DARWIN) {
    if (arch === ARCH_ARM64) {
      return {
        url: `${CLOUDFLARED_RELEASE_BASE_URL}${POSIX_SEPARATOR}${CLOUDFLARED_ASSET_DARWIN_ARM64}`,
        format: "tgz",
        binaryName,
      };
    }
    if (arch === ARCH_X64) {
      return {
        url: `${CLOUDFLARED_RELEASE_BASE_URL}${POSIX_SEPARATOR}${CLOUDFLARED_ASSET_DARWIN_X64}`,
        format: "tgz",
        binaryName,
      };
    }
  }

  throw new CliConfigError(
    `Automatic cloudflared download is not supported on ${platform}/${arch}. ${buildManualInstallHint()}`,
  );
}

export function probeCloudflaredOnPath(
  command: string,
  env: NodeJS.ProcessEnv,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (available: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(available);
    };

    const child = spawn(command, [CLOUDFLARED_VERSION_FLAG], {
      env,
      shell: false,
      stdio: STDIO_IGNORE,
    });

    const timer = setTimeout(() => {
      child.kill(SIGNAL_SIGKILL);
      finish(false);
    }, CLOUDFLARED_PROBE_TIMEOUT_MS);

    child.once("error", () => {
      finish(false);
    });
    child.once("close", (code) => {
      finish(code === CLI_EXIT_OK);
    });
  });
}

export async function extractCloudflaredTgz(
  archivePath: string,
  extractDir: string,
  binaryName: string,
): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const stderrChunks: string[] = [];

    const finish = (error?: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error !== undefined) {
        reject(error);
      } else {
        resolve();
      }
    };

    const child = spawn(
      TAR_COMMAND,
      [TAR_FLAG_EXTRACT_GZIP_FILE, archivePath, TAR_FLAG_DIRECTORY, extractDir],
      {
        shell: false,
        stdio: [STDIO_IGNORE, STDIO_PIPE, STDIO_PIPE],
      },
    );

    if (child.stderr !== null) {
      child.stderr.on("data", (chunk: Buffer | string) => {
        stderrChunks.push(
          typeof chunk === "string" ? chunk : chunk.toString(UTF8_ENCODING),
        );
      });
    }

    const timer = setTimeout(() => {
      child.kill(SIGNAL_SIGKILL);
      finish(new CliConfigError(ERROR_MESSAGE_CLOUDFLARED_EXTRACT_FAILED));
    }, CLOUDFLARED_EXTRACT_TIMEOUT_MS);

    child.once("error", (error) => {
      finish(
        new CliConfigError(
          `${ERROR_MESSAGE_CLOUDFLARED_EXTRACT_FAILED} ${error.message}`,
        ),
      );
    });

    child.once("close", (code) => {
      if (code === CLI_EXIT_OK) {
        finish();
        return;
      }
      const detail = stderrChunks.join("").trim();
      const suffix = detail.length > ZERO ? ` ${detail}` : "";
      finish(
        new CliConfigError(
          `${ERROR_MESSAGE_CLOUDFLARED_EXTRACT_FAILED}${suffix}`,
        ),
      );
    });
  });

  const extractedPath = path.join(extractDir, binaryName);
  if (!(await isExistingFile(extractedPath))) {
    throw new CliConfigError(
      `${ERROR_MESSAGE_CLOUDFLARED_EXTRACT_FAILED} Missing ${binaryName} in archive.`,
    );
  }
  return extractedPath;
}

async function downloadToFile(params: {
  readonly url: string;
  readonly destinationPath: string;
  readonly fetchImpl: typeof fetch;
  readonly timeoutMs: number;
}): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, params.timeoutMs);

  let fileHandle: fs.FileHandle | null = null;
  try {
    const response = await params.fetchImpl(params.url, {
      method: HTTP_METHOD_GET,
      redirect: FETCH_REDIRECT_FOLLOW,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new CliConfigError(
        `Failed to download cloudflared (HTTP ${response.status}). ${buildManualInstallHint()}`,
      );
    }

    fileHandle = await fs.open(params.destinationPath, "w");
    let totalBytes = ZERO;

    if (response.body !== null) {
      const reader = response.body.getReader();
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) {
            break;
          }
          totalBytes += chunk.value.byteLength;
          if (totalBytes > CLOUDFLARED_MAX_BINARY_BYTES) {
            await reader.cancel().catch(() => undefined);
            throw new CliConfigError(ERROR_MESSAGE_CLOUDFLARED_DOWNLOAD_TOO_LARGE);
          }
          await fileHandle.write(chunk.value);
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      const buffer = Buffer.from(await response.arrayBuffer());
      totalBytes = buffer.byteLength;
      if (totalBytes > CLOUDFLARED_MAX_BINARY_BYTES) {
        throw new CliConfigError(ERROR_MESSAGE_CLOUDFLARED_DOWNLOAD_TOO_LARGE);
      }
      if (totalBytes > ZERO) {
        await fileHandle.write(buffer);
      }
    }

    if (totalBytes === ZERO) {
      throw new CliConfigError(ERROR_MESSAGE_CLOUDFLARED_EMPTY_DOWNLOAD);
    }
  } catch (error) {
    if (error instanceof CliConfigError) {
      throw error;
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new CliConfigError(
      `Failed to download cloudflared: ${detail}. ${buildManualInstallHint()}`,
    );
  } finally {
    clearTimeout(timer);
    if (fileHandle !== null) {
      await fileHandle.close().catch(() => undefined);
    }
  }
}

export async function ensureCloudflared(
  options: EnsureCloudflaredOptions = {},
): Promise<ResolvedCloudflared> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const homeDir = options.homeDir ?? os.homedir();
  const configDir =
    options.configDir ?? resolveConfigDirPath({ env, platform, homeDir });

  const forceUpdate = options.forceUpdate ?? false;
  const envOverride = getTrimmedEnvValue(env, ENV_VAR_CLOUDFLARED_PATH);
  if (envOverride !== undefined) {
    if (forceUpdate) {
      throw new CliConfigError(ERROR_MESSAGE_CLOUDFLARED_UPDATE_WITH_ENV_OVERRIDE);
    }
    const resolvedOverride = path.resolve(envOverride);
    if (!(await isExistingFile(resolvedOverride))) {
      throw new CliConfigError(
        `${ENV_VAR_CLOUDFLARED_PATH} points to a missing file: ${resolvedOverride}. Update ${ENV_VAR_CLOUDFLARED_PATH} or unset it to let dirpeek manage cloudflared automatically.`,
      );
    }
    return {
      binaryPath: resolvedOverride,
      source: "env",
    };
  }

  const managedPath = resolveManagedCloudflaredPath({
    env,
    platform,
    homeDir,
    configDir,
  });
  if (!forceUpdate && (await isExistingFile(managedPath))) {
    return {
      binaryPath: managedPath,
      source: "managed",
    };
  }

  const binaryName = getCloudflaredBinaryName(platform);
  const probeSystemPath = options.probeSystemPath ?? probeCloudflaredOnPath;
  if (!forceUpdate && (await probeSystemPath(binaryName, env))) {
    return {
      binaryPath: binaryName,
      source: "path",
    };
  }

  const asset = getCloudflaredReleaseAsset(platform, arch);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const extractTgz = options.extractTgz ?? extractCloudflaredTgz;
  const downloadTimeoutMs =
    options.downloadTimeoutMs ?? CLOUDFLARED_DOWNLOAD_TIMEOUT_MS;

  const ownedByDirpeek = isOwnedConfigDir(configDir, {
    env,
    platform,
    homeDir,
  });
  await ensureConfigDir(configDir, platform, { ownedByDirpeek });
  const binDir = path.dirname(managedPath);
  await ensureConfigDir(binDir, platform, { ownedByDirpeek });

  options.onStatus?.(
    forceUpdate
      ? `Updating cloudflared into ${managedPath}...`
      : `Downloading cloudflared into ${managedPath}...`,
  );

  const suffix = crypto
    .randomBytes(CLI_TEMP_FILE_RANDOM_BYTES)
    .toString(HEX_ENCODING);

  if (asset.format === "binary") {
    const tempPath = `${managedPath}.${process.pid}.${suffix}${TEMP_FILE_SUFFIX}`;
    try {
      await downloadToFile({
        url: asset.url,
        destinationPath: tempPath,
        fetchImpl,
        timeoutMs: downloadTimeoutMs,
      });
      if (platform !== PLATFORM_WIN32) {
        await fs.chmod(tempPath, CLOUDFLARED_EXECUTABLE_MODE);
      }
      await fs.rename(tempPath, managedPath);
    } catch (error) {
      await fs.rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }

    return {
      binaryPath: managedPath,
      source: "downloaded",
    };
  }

  const tempArchivePath = `${managedPath}.${process.pid}.${suffix}${CLOUDFLARED_ARCHIVE_TEMP_SUFFIX}`;
  const extractDir = path.join(
    binDir,
    `${CLOUDFLARED_EXTRACT_DIR_PREFIX}${process.pid}-${suffix}`,
  );
  try {
    await downloadToFile({
      url: asset.url,
      destinationPath: tempArchivePath,
      fetchImpl,
      timeoutMs: downloadTimeoutMs,
    });
    await fs.mkdir(extractDir, { recursive: true });
    const extractedBinaryPath = await extractTgz(
      tempArchivePath,
      extractDir,
      asset.binaryName,
    );
    if (!(await isExistingFile(extractedBinaryPath))) {
      throw new CliConfigError(
        `${ERROR_MESSAGE_CLOUDFLARED_EXTRACT_FAILED} Extracted binary not found.`,
      );
    }
    if (platform !== PLATFORM_WIN32) {
      await fs.chmod(extractedBinaryPath, CLOUDFLARED_EXECUTABLE_MODE);
    }
    await fs.rename(extractedBinaryPath, managedPath);
  } finally {
    await fs.rm(tempArchivePath, { force: true }).catch(() => undefined);
    await fs
      .rm(extractDir, { recursive: true, force: true })
      .catch(() => undefined);
  }

  return {
    binaryPath: managedPath,
    source: "downloaded",
  };
}
