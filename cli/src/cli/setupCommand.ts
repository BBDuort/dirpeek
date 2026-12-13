import { NEWLINE_CHAR } from "../constants.js";
import { ensureCloudflared } from "../temp/cloudflaredInstaller.js";
import type { EnsureCloudflaredFunction } from "../temp/cloudflaredTypes.js";
import {
  ensureConfigDir,
  isOwnedConfigDir,
  resolveConfigDirPath,
} from "./config.js";
import { CLI_EXIT_OK } from "./constants.js";
import { formatLightweightSetupSummary } from "./format.js";
import type { CliIo, FetchFunction } from "./types.js";

export interface RunSetupCommandParams {
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly arch: NodeJS.Architecture;
  readonly homeDir: string;
  readonly io: CliIo;
  readonly forceUpdate?: boolean;
  readonly ensureCloudflared?: EnsureCloudflaredFunction;
  readonly fetchImpl?: FetchFunction;
}

function writeLine(stream: NodeJS.WritableStream, line: string): void {
  stream.write(`${line}${NEWLINE_CHAR}`);
}

export async function runSetupCommand(
  params: RunSetupCommandParams,
): Promise<number> {
  const ensureBinary = params.ensureCloudflared ?? ensureCloudflared;
  const configDir = resolveConfigDirPath({
    env: params.env,
    platform: params.platform,
    homeDir: params.homeDir,
  });
  const ownedByDirpeek = isOwnedConfigDir(configDir, {
    env: params.env,
    platform: params.platform,
    homeDir: params.homeDir,
  });

  await ensureConfigDir(configDir, params.platform, { ownedByDirpeek });

  const forceUpdate = params.forceUpdate ?? false;
  writeLine(
    params.io.stdout,
    forceUpdate
      ? "Updating managed cloudflared binary..."
      : "Preparing local dirpeek environment...",
  );

  const resolved = await ensureBinary({
    env: params.env,
    platform: params.platform,
    arch: params.arch,
    homeDir: params.homeDir,
    configDir,
    ...(forceUpdate ? { forceUpdate: true } : {}),
    ...(params.fetchImpl !== undefined ? { fetchImpl: params.fetchImpl } : {}),
    onStatus: (message) => {
      writeLine(params.io.stdout, message);
    },
  });

  writeLine(params.io.stdout, "");
  writeLine(
    params.io.stdout,
    formatLightweightSetupSummary({
      configDir,
      cloudflaredPath: resolved.binaryPath,
      cloudflaredSource: resolved.source,
      ...(forceUpdate ? { updated: true } : {}),
    }),
  );

  return CLI_EXIT_OK;
}
