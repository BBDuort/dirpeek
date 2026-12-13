import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PARENT_SEGMENT, ZERO } from "../constants.js";
import { ENV_VAR_RELAY_DIR } from "./constants.js";
import { CliConfigError } from "./errors.js";
import {
  ERROR_MESSAGE_RELAY_DIR_NOT_FOUND,
  RELAY_DIR_NAME,
  WRANGLER_CONFIG_FILE_NAME,
} from "./setupConstants.js";

export interface ResolveRelayDirectoryOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly moduleUrl?: string;
}

async function hasWranglerConfig(dirPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(path.join(dirPath, WRANGLER_CONFIG_FILE_NAME));
    return stat.isFile();
  } catch {
    return false;
  }
}

export async function resolveRelayDirectory(
  options: ResolveRelayDirectoryOptions = {},
): Promise<string> {
  const env = options.env ?? process.env;
  const rawOverride = env[ENV_VAR_RELAY_DIR];
  if (typeof rawOverride === "string" && rawOverride.trim().length > ZERO) {
    const overrideDir = path.resolve(rawOverride.trim());
    if (await hasWranglerConfig(overrideDir)) {
      return overrideDir;
    }
    throw new CliConfigError(
      `${ENV_VAR_RELAY_DIR} does not contain ${WRANGLER_CONFIG_FILE_NAME}: ${overrideDir}`,
    );
  }

  const moduleDir = path.dirname(
    fileURLToPath(options.moduleUrl ?? import.meta.url),
  );
  const cliPackageRoot = path.resolve(
    moduleDir,
    PARENT_SEGMENT,
    PARENT_SEGMENT,
  );
  const candidates = [
    path.join(cliPackageRoot, RELAY_DIR_NAME),
    path.resolve(cliPackageRoot, PARENT_SEGMENT, RELAY_DIR_NAME),
  ];

  for (const candidate of candidates) {
    if (await hasWranglerConfig(candidate)) {
      return candidate;
    }
  }

  throw new CliConfigError(ERROR_MESSAGE_RELAY_DIR_NOT_FOUND);
}
