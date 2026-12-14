import fs from "node:fs/promises";
import path from "node:path";
import { UTF8_ENCODING } from "../constants.js";
import { constantTimeTokenEqual } from "../temp/auth.js";
import {
  ensureConfigDir,
  generateRelaySecret,
  isOwnedConfigDir,
  resolveConfigDirPath,
  resolveConfigFilePath,
  writePrivateJson,
} from "./config.js";
import { CONFIG_FILE_MODE, FILE_NOT_FOUND_CODE, PLATFORM_WIN32 } from "./constants.js";
import { CliConfigError } from "./errors.js";
import {
  SERVE_CONFIG_COLLISION,
  SERVE_FILE_EXISTS_CODE,
  SERVE_FILE_NAME,
  SERVE_INVALID_TOKEN,
  SERVE_STORAGE_ERROR,
  SERVE_TOKEN_LENGTH,
  SERVE_TOKEN_PATTERN,
} from "./serveConstants.js";
import type { RunServeCommandParams } from "./serveCommand.js";

interface ServeCredential {
  readonly token: string;
  readonly filePath?: string;
  readonly isTokenCurrent?: () => Promise<boolean>;
}

function validateToken(value: unknown): string {
  if (typeof value !== "string" || value.length !== SERVE_TOKEN_LENGTH || !SERVE_TOKEN_PATTERN.test(value)) {
    throw new CliConfigError(SERVE_INVALID_TOKEN);
  }
  return value;
}

async function readToken(filePath: string): Promise<string | null> {
  try {
    const stat = await fs.lstat(filePath);
    if (!stat.isFile()) {
      throw new CliConfigError(SERVE_STORAGE_ERROR);
    }
    const data = JSON.parse(await fs.readFile(filePath, UTF8_ENCODING));
    return validateToken(data?.token);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === FILE_NOT_FOUND_CODE) {
      return null;
    }
    if (error instanceof SyntaxError) {
      throw new CliConfigError(SERVE_INVALID_TOKEN);
    }
    throw error;
  }
}

async function loadOrCreateToken(
  filePath: string,
  platform: NodeJS.Platform,
  generate: () => string,
  rotate: boolean,
): Promise<string> {
  if (!rotate) {
    const stored = await readToken(filePath);
    if (stored !== null) {
      if (platform !== PLATFORM_WIN32) {
        await fs.chmod(filePath, CONFIG_FILE_MODE);
      }
      return stored;
    }
  }
  const token = validateToken(generate());
  try {
    await writePrivateJson(filePath, { token }, platform, rotate ? "replace" : "create");
    return token;
  } catch (error) {
    if (!rotate && (error as NodeJS.ErrnoException).code === SERVE_FILE_EXISTS_CODE) {
      return validateToken(await readToken(filePath));
    }
    throw error;
  }
}

export async function resolveServeCredential(params: RunServeCommandParams): Promise<ServeCredential> {
  const generate = params.generateSecret ?? generateRelaySecret;
  if (!params.command.sticky) {
    return { token: validateToken(generate()) };
  }

  const dir = resolveConfigDirPath(params);
  const filePath = path.join(dir, SERVE_FILE_NAME);
  if (path.basename(resolveConfigFilePath(params)).toLowerCase() === SERVE_FILE_NAME) {
    throw new CliConfigError(SERVE_CONFIG_COLLISION);
  }

  try {
    await ensureConfigDir(dir, params.platform, { ownedByDirpeek: isOwnedConfigDir(dir, params) });
    const token = await loadOrCreateToken(filePath, params.platform, generate, params.command.rotate);
    return {
      token,
      filePath,
      async isTokenCurrent() {
        const stored = await readToken(filePath).catch(() => null);
        return stored !== null && constantTimeTokenEqual(stored, token);
      },
    };
  } catch (error) {
    if (error instanceof CliConfigError) {
      throw error;
    }
    throw new CliConfigError(SERVE_STORAGE_ERROR);
  }
}
