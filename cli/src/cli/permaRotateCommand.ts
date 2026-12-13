import { RELAY_SECRET_ENV_VAR } from "@dirpeek/shared";
import { NEWLINE_CHAR, ZERO } from "../constants.js";
import { buildRelayStickyMcpUrl } from "../relay/url.js";
import { copyTextToClipboard } from "./clipboard.js";
import { ensureWranglerAuthenticated } from "./cloudflareAuth.js";
import {
  verifyManagedRelayTarget,
  verifyWranglerAccountMatch,
} from "./cloudflareTarget.js";
import {
  generateRelaySecret,
  resolveConfigFilePath,
  resolveEffectiveConfig,
  saveStoredConfig,
} from "./config.js";
import {
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  ERROR_MESSAGE_PERMA_ROTATE_NON_INTERACTIVE,
  PROMPT_PERMA_ROTATE_CONFIRM,
  SUBCOMMAND_ROTATE,
} from "./constants.js";
import { CliConfigError, CliUsageError } from "./errors.js";
import { formatPermaRotateSummary, redactSecretFromText } from "./format.js";
import { promptYesNoConfirmation } from "./prompt.js";
import { resolveRelayDirectory } from "./relayLocator.js";
import {
  ERROR_MESSAGE_CLOUDFLARE_ROTATE_LOGIN_FAILED,
  ERROR_MESSAGE_ROTATE_UNAUTHENTICATED_NON_INTERACTIVE,
  ERROR_MESSAGE_SECRET_UPLOAD_FAILED,
  WRANGLER_SUBCOMMAND_PUT,
  WRANGLER_SUBCOMMAND_SECRET,
} from "./setupConstants.js";
import type {
  CliIo,
  ClipboardCopier,
  ConfirmRotateFunction,
  PermaRotateCommandOptions,
  WranglerRunner,
} from "./types.js";
import { stripAnsiCodes } from "./wranglerOutput.js";
import { createDefaultWranglerRunner } from "./wranglerRunner.js";

export interface RunPermaRotateCommandParams {
  readonly command: PermaRotateCommandOptions;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly io: CliIo;
  readonly runWrangler?: WranglerRunner;
  readonly confirmRotate?: ConfirmRotateFunction;
  readonly copyToClipboard?: ClipboardCopier;
  readonly generateSecret?: () => string;
}

function writeLine(stream: NodeJS.WritableStream, line: string): void {
  stream.write(`${line}${NEWLINE_CHAR}`);
}

function redactSecretForms(text: string, secret: string): string {
  if (secret.length === ZERO) {
    return text;
  }
  const encodedSecret = encodeURIComponent(secret);
  const firstPass = redactSecretFromText(text, secret);
  if (encodedSecret === secret) {
    return firstPass;
  }
  return redactSecretFromText(firstPass, encodedSecret);
}

export async function runPermaRotateCommand(
  params: RunPermaRotateCommandParams,
): Promise<number> {
  const config = await resolveEffectiveConfig({
    env: params.env,
    platform: params.platform,
    homeDir: params.homeDir,
  });
  verifyManagedRelayTarget(config, SUBCOMMAND_ROTATE);

  if (!params.command.yes) {
    if (params.confirmRotate !== undefined) {
      const confirmed = await params.confirmRotate();
      if (!confirmed) {
        writeLine(
          params.io.stdout,
          "Secret rotation cancelled. No remote secret or local files were modified.",
        );
        return CLI_EXIT_OK;
      }
    } else {
      if (!params.io.isInteractive) {
        throw new CliUsageError(ERROR_MESSAGE_PERMA_ROTATE_NON_INTERACTIVE);
      }
      const confirmation = await promptYesNoConfirmation(
        params.io,
        PROMPT_PERMA_ROTATE_CONFIRM,
      );
      if (confirmation === "cancelled") {
        writeLine(
          params.io.stderr,
          "Secret rotation cancelled. No remote secret or local files were modified.",
        );
        return CLI_EXIT_ERROR;
      }
      if (confirmation !== "yes") {
        writeLine(
          params.io.stdout,
          "Secret rotation cancelled. No remote secret or local files were modified.",
        );
        return CLI_EXIT_OK;
      }
    }
  }

  const runWrangler = params.runWrangler ?? createDefaultWranglerRunner();
  const copyToClipboard = params.copyToClipboard ?? copyTextToClipboard;
  const generateSecret = params.generateSecret ?? generateRelaySecret;
  const relayDir = await resolveRelayDirectory({ env: params.env });

  const authInfo = await ensureWranglerAuthenticated({
    runWrangler,
    relayDir,
    env: params.env,
    io: params.io,
    nonInteractiveErrorMessage: ERROR_MESSAGE_ROTATE_UNAUTHENTICATED_NON_INTERACTIVE,
    loginFailedErrorMessage: ERROR_MESSAGE_CLOUDFLARE_ROTATE_LOGIN_FAILED,
    verifyAccountAfterLogin: config.accountId !== undefined,
  });
  verifyWranglerAccountMatch({
    ...(config.accountId !== undefined
      ? { expectedAccountId: config.accountId }
      : {}),
    reportedAccountIds: authInfo.accountIds,
    env: params.env,
    actionLabel: SUBCOMMAND_ROTATE,
  });

  writeLine(
    params.io.stdout,
    `Generating and uploading a new ${RELAY_SECRET_ENV_VAR}...`,
  );
  const newSecret = generateSecret();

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
      stdinInput: `${newSecret}${NEWLINE_CHAR}`,
      io: params.io,
    });

    if (secretResult.exitCode !== CLI_EXIT_OK) {
      const cleanDetail = stripAnsiCodes(secretResult.stderr).trim();
      const detailSuffix =
        cleanDetail.length > ZERO
          ? ` ${redactSecretForms(cleanDetail, newSecret)}`
          : "";
      throw new CliConfigError(
        `${ERROR_MESSAGE_SECRET_UPLOAD_FAILED}${detailSuffix}`,
      );
    }

    const configPath = resolveConfigFilePath({
      env: params.env,
      platform: params.platform,
      homeDir: params.homeDir,
    });
    const saved = await saveStoredConfig(
      configPath,
      {
        relayUrl: config.relayUrl,
        secret: newSecret,
        ...(config.workerName !== undefined
          ? { workerName: config.workerName }
          : {}),
        ...(config.accountId !== undefined
          ? { accountId: config.accountId }
          : {}),
      },
      params.platform,
    );

    const stickyMcpUrl = buildRelayStickyMcpUrl(saved.relayUrl, saved.secret);
    const clipboardResult = await copyToClipboard(stickyMcpUrl, {
      platform: params.platform,
      env: params.env,
    }).catch(() => ({ copied: false }));

    const envSecret = params.env[RELAY_SECRET_ENV_VAR];
    const hasEnvSecretOverride =
      typeof envSecret === "string" && envSecret.trim().length > ZERO;

    writeLine(params.io.stdout, "");
    writeLine(
      params.io.stdout,
      formatPermaRotateSummary({
        configPath,
        relayUrl: saved.relayUrl,
        copiedToClipboard: clipboardResult.copied,
        hasEnvSecretOverride,
      }),
    );

    return CLI_EXIT_OK;
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const safeMessage = redactSecretForms(
      redactSecretForms(rawMessage, newSecret),
      config.secret,
    );
    if (error instanceof CliUsageError) {
      throw new CliUsageError(safeMessage);
    }
    throw new CliConfigError(safeMessage);
  }
}
