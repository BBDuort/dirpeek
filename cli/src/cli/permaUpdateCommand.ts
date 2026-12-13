import { NEWLINE_CHAR } from "../constants.js";
import { buildRelayHealthUrl } from "../relay/url.js";
import { ensureWranglerAuthenticated } from "./cloudflareAuth.js";
import {
  verifyManagedRelayTarget,
  verifyWranglerAccountMatch,
} from "./cloudflareTarget.js";
import { resolveEffectiveConfig } from "./config.js";
import { CLI_EXIT_OK, SUBCOMMAND_UPDATE } from "./constants.js";
import { CliConfigError } from "./errors.js";
import { formatPermaUpdateSummary } from "./format.js";
import { verifyRelayHealth } from "./healthCheck.js";
import { resolveRelayDirectory } from "./relayLocator.js";
import {
  ERROR_MESSAGE_CLOUDFLARE_UPDATE_LOGIN_FAILED,
  ERROR_MESSAGE_RELAY_UPDATE_FAILED,
  ERROR_MESSAGE_UPDATE_UNAUTHENTICATED_NON_INTERACTIVE,
  WRANGLER_SUBCOMMAND_DEPLOY,
} from "./setupConstants.js";
import type {
  CliIo,
  FetchFunction,
  SleepFunction,
  WranglerRunner,
} from "./types.js";
import { createDefaultWranglerRunner } from "./wranglerRunner.js";

export interface RunPermaUpdateCommandParams {
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly io: CliIo;
  readonly runWrangler?: WranglerRunner;
  readonly fetchImpl?: FetchFunction;
  readonly sleep?: SleepFunction;
}

function writeLine(stream: NodeJS.WritableStream, line: string): void {
  stream.write(`${line}${NEWLINE_CHAR}`);
}

export async function runPermaUpdateCommand(
  params: RunPermaUpdateCommandParams,
): Promise<number> {
  const config = await resolveEffectiveConfig({
    env: params.env,
    platform: params.platform,
    homeDir: params.homeDir,
  });
  verifyManagedRelayTarget(config, SUBCOMMAND_UPDATE);

  const runWrangler = params.runWrangler ?? createDefaultWranglerRunner();
  const relayDir = await resolveRelayDirectory({ env: params.env });

  const authInfo = await ensureWranglerAuthenticated({
    runWrangler,
    relayDir,
    env: params.env,
    io: params.io,
    nonInteractiveErrorMessage: ERROR_MESSAGE_UPDATE_UNAUTHENTICATED_NON_INTERACTIVE,
    loginFailedErrorMessage: ERROR_MESSAGE_CLOUDFLARE_UPDATE_LOGIN_FAILED,
    verifyAccountAfterLogin: config.accountId !== undefined,
  });
  verifyWranglerAccountMatch({
    ...(config.accountId !== undefined
      ? { expectedAccountId: config.accountId }
      : {}),
    reportedAccountIds: authInfo.accountIds,
    env: params.env,
    actionLabel: SUBCOMMAND_UPDATE,
  });

  writeLine(
    params.io.stdout,
    "Updating your private dirpeek relay Worker on Cloudflare Workers...",
  );
  const deployResult = await runWrangler({
    args: [WRANGLER_SUBCOMMAND_DEPLOY],
    cwd: relayDir,
    env: params.env,
    mode: "stream_capture",
    io: params.io,
  });

  if (deployResult.exitCode !== CLI_EXIT_OK) {
    throw new CliConfigError(ERROR_MESSAGE_RELAY_UPDATE_FAILED);
  }

  const healthUrl = buildRelayHealthUrl(config.relayUrl);
  writeLine(params.io.stdout, `Verifying relay health at ${healthUrl}...`);
  await verifyRelayHealth({
    relayUrl: config.relayUrl,
    ...(params.fetchImpl !== undefined ? { fetchImpl: params.fetchImpl } : {}),
    ...(params.sleep !== undefined ? { sleep: params.sleep } : {}),
  });

  writeLine(params.io.stdout, "");
  writeLine(
    params.io.stdout,
    formatPermaUpdateSummary({
      relayUrl: config.relayUrl,
    }),
  );

  return CLI_EXIT_OK;
}
