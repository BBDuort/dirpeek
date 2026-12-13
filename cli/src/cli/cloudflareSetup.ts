import { RELAY_SECRET_ENV_VAR } from "@dirpeek/shared";
import { NEWLINE_CHAR, ZERO } from "../constants.js";
import {
  buildRelayHealthUrl,
  buildRelayStickyMcpUrl,
} from "../relay/url.js";
import { copyTextToClipboard } from "./clipboard.js";
import {
  generateRelaySecret,
  resolveConfigFilePath,
  saveStoredConfig,
} from "./config.js";
import { CLI_EXIT_OK } from "./constants.js";
import { CliConfigError, CliUsageError } from "./errors.js";
import { formatSetupSummary, redactSecretFromText } from "./format.js";
import { verifyRelayHealth } from "./healthCheck.js";
import { resolveRelayDirectory } from "./relayLocator.js";
import {
  ERROR_MESSAGE_CLOUDFLARE_LOGIN_FAILED,
  ERROR_MESSAGE_DEPLOY_URL_NOT_FOUND,
  ERROR_MESSAGE_NON_INTERACTIVE_SETUP,
  ERROR_MESSAGE_RELAY_DEPLOY_FAILED,
  ERROR_MESSAGE_SECRET_UPLOAD_FAILED,
  RELAY_WORKER_NAME,
  SETUP_STEP_AUTH,
  SETUP_STEP_DEPLOY,
  SETUP_STEP_HEALTH,
  SETUP_STEP_PERSIST,
  SETUP_STEP_SECRET,
  SETUP_TOTAL_STEPS,
  WRANGLER_SUBCOMMAND_DEPLOY,
  WRANGLER_SUBCOMMAND_LOGIN,
  WRANGLER_SUBCOMMAND_PUT,
  WRANGLER_SUBCOMMAND_SECRET,
  WRANGLER_SUBCOMMAND_WHOAMI,
} from "./setupConstants.js";
import type {
  CliIo,
  ClipboardCopier,
  FetchFunction,
  SleepFunction,
  WranglerRunner,
} from "./types.js";
import {
  extractWorkersDevUrl,
  isWranglerAuthenticated,
  resolveSingleWranglerAccountId,
  stripAnsiCodes,
} from "./wranglerOutput.js";
import { createDefaultWranglerRunner } from "./wranglerRunner.js";

export interface RunCloudflareSetupParams {
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly io: CliIo;
  readonly runWrangler?: WranglerRunner;
  readonly fetchImpl?: FetchFunction;
  readonly copyToClipboard?: ClipboardCopier;
  readonly generateSecret?: () => string;
  readonly sleep?: SleepFunction;
}

function writeLine(stream: NodeJS.WritableStream, line: string): void {
  stream.write(`${line}${NEWLINE_CHAR}`);
}

function formatStepPrefix(stepNumber: number): string {
  return `[${stepNumber}/${SETUP_TOTAL_STEPS}]`;
}

function redactGeneratedSecret(text: string, secret: string): string {
  const encodedSecret = encodeURIComponent(secret);
  const firstPass = redactSecretFromText(text, secret);
  if (encodedSecret === secret) {
    return firstPass;
  }
  return redactSecretFromText(firstPass, encodedSecret);
}

export async function runCloudflareSetup(
  params: RunCloudflareSetupParams,
): Promise<number> {
  if (!params.io.isInteractive) {
    throw new CliUsageError(ERROR_MESSAGE_NON_INTERACTIVE_SETUP);
  }

  const runWrangler = params.runWrangler ?? createDefaultWranglerRunner();
  const copyToClipboard = params.copyToClipboard ?? copyTextToClipboard;
  const generateSecret = params.generateSecret ?? generateRelaySecret;

  const relayDir = await resolveRelayDirectory({ env: params.env });

  writeLine(
    params.io.stdout,
    `${formatStepPrefix(SETUP_STEP_AUTH)} Checking Cloudflare account authentication...`,
  );
  const whoamiResult = await runWrangler({
    args: [WRANGLER_SUBCOMMAND_WHOAMI],
    cwd: relayDir,
    env: params.env,
    mode: "capture",
    io: params.io,
  });

  let detectedAccountId: string | undefined;
  if (!isWranglerAuthenticated(whoamiResult)) {
    writeLine(
      params.io.stdout,
      "Not signed in to Cloudflare yet. Opening a browser window to sign into your free Cloudflare account...",
    );
    const loginResult = await runWrangler({
      args: [WRANGLER_SUBCOMMAND_LOGIN],
      cwd: relayDir,
      env: params.env,
      mode: "interactive",
      io: params.io,
    });
    if (loginResult.exitCode !== CLI_EXIT_OK) {
      throw new CliConfigError(ERROR_MESSAGE_CLOUDFLARE_LOGIN_FAILED);
    }
    detectedAccountId = resolveSingleWranglerAccountId(loginResult, params.env);
  } else {
    writeLine(params.io.stdout, "Cloudflare account authenticated.");
    detectedAccountId = resolveSingleWranglerAccountId(whoamiResult, params.env);
  }

  writeLine(
    params.io.stdout,
    `${formatStepPrefix(SETUP_STEP_DEPLOY)} Deploying your private dirpeek relay to Cloudflare Workers...`,
  );
  const deployResult = await runWrangler({
    args: [WRANGLER_SUBCOMMAND_DEPLOY],
    cwd: relayDir,
    env: params.env,
    mode: "stream_capture",
    io: params.io,
  });

  if (deployResult.exitCode !== CLI_EXIT_OK) {
    throw new CliConfigError(ERROR_MESSAGE_RELAY_DEPLOY_FAILED);
  }

  const relayUrl = extractWorkersDevUrl(
    deployResult.stdout,
    deployResult.stderr,
  );
  if (relayUrl === null) {
    throw new CliConfigError(ERROR_MESSAGE_DEPLOY_URL_NOT_FOUND);
  }

  writeLine(
    params.io.stdout,
    `${formatStepPrefix(SETUP_STEP_SECRET)} Generating and uploading ${RELAY_SECRET_ENV_VAR}...`,
  );
  const secret = generateSecret();

  try {
    const secretResult = await runWrangler({
      args: [
        WRANGLER_SUBCOMMAND_SECRET,
        WRANGLER_SUBCOMMAND_PUT,
        RELAY_SECRET_ENV_VAR,
      ],
      cwd: relayDir,
      env: params.env,
      mode: "capture",
      stdinInput: `${secret}${NEWLINE_CHAR}`,
      io: params.io,
    });

    if (secretResult.exitCode !== CLI_EXIT_OK) {
      const cleanDetail = stripAnsiCodes(secretResult.stderr).trim();
      const detailSuffix =
        cleanDetail.length > ZERO
          ? ` ${redactGeneratedSecret(cleanDetail, secret)}`
          : "";
      throw new CliConfigError(
        `${ERROR_MESSAGE_SECRET_UPLOAD_FAILED}${detailSuffix}`,
      );
    }

    const healthUrl = buildRelayHealthUrl(relayUrl);
    writeLine(
      params.io.stdout,
      `${formatStepPrefix(SETUP_STEP_HEALTH)} Verifying relay health at ${healthUrl}...`,
    );
    await verifyRelayHealth({
      relayUrl,
      ...(params.fetchImpl !== undefined ? { fetchImpl: params.fetchImpl } : {}),
      ...(params.sleep !== undefined ? { sleep: params.sleep } : {}),
    });

    writeLine(
      params.io.stdout,
      `${formatStepPrefix(SETUP_STEP_PERSIST)} Saving configuration and copying your sticky MCP URL...`,
    );
    const configPath = resolveConfigFilePath({
      env: params.env,
      platform: params.platform,
      homeDir: params.homeDir,
    });
    const saved = await saveStoredConfig(
      configPath,
      {
        relayUrl,
        secret,
        workerName: RELAY_WORKER_NAME,
        ...(detectedAccountId !== undefined
          ? { accountId: detectedAccountId }
          : {}),
      },
      params.platform,
    );

    const stickyMcpUrl = buildRelayStickyMcpUrl(saved.relayUrl, saved.secret);
    const clipboardResult = await copyToClipboard(stickyMcpUrl, {
      platform: params.platform,
      env: params.env,
    });

    writeLine(params.io.stdout, "");
    writeLine(
      params.io.stdout,
      formatSetupSummary({
        configPath,
        relayUrl: saved.relayUrl,
        copiedToClipboard: clipboardResult.copied,
      }),
    );

    return CLI_EXIT_OK;
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const safeMessage = redactGeneratedSecret(rawMessage, secret);
    if (error instanceof CliUsageError) {
      throw new CliUsageError(safeMessage);
    }
    throw new CliConfigError(safeMessage);
  }
}
