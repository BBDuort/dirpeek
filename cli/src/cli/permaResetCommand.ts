import fs from "node:fs/promises";
import { NEWLINE_CHAR, ZERO } from "../constants.js";
import { ensureWranglerAuthenticated } from "./cloudflareAuth.js";
import {
  verifyManagedRelayTarget,
  verifyWranglerAccountMatch,
} from "./cloudflareTarget.js";
import {
  resolveConfigFilePath,
  resolveOptionalEffectiveConfig,
} from "./config.js";
import {
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  ERROR_MESSAGE_PERMA_RESET_NON_INTERACTIVE,
  FILE_NOT_FOUND_CODE,
  PROMPT_PERMA_RESET_CONFIRM,
  SUBCOMMAND_RESET,
} from "./constants.js";
import { CliConfigError, CliUsageError } from "./errors.js";
import { formatPermaResetSummary } from "./format.js";
import { promptYesNoConfirmation } from "./prompt.js";
import { resolveRelayDirectory } from "./relayLocator.js";
import {
  ERROR_MESSAGE_CLOUDFLARE_RESET_LOGIN_FAILED,
  ERROR_MESSAGE_RELAY_DELETE_FAILED,
  ERROR_MESSAGE_RESET_UNAUTHENTICATED_NON_INTERACTIVE,
  RELAY_WORKER_NAME,
  WRANGLER_FLAG_FORCE,
  WRANGLER_FLAG_NAME,
  WRANGLER_SUBCOMMAND_DELETE,
} from "./setupConstants.js";
import type {
  CliIo,
  ConfirmResetFunction,
  PermaResetCommandOptions,
  WranglerRunner,
} from "./types.js";
import {
  isWranglerWorkerNotFound,
  stripAnsiCodes,
} from "./wranglerOutput.js";
import { createDefaultWranglerRunner } from "./wranglerRunner.js";

export interface RunPermaResetCommandParams {
  readonly command: PermaResetCommandOptions;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly io: CliIo;
  readonly runWrangler?: WranglerRunner;
  readonly confirmReset?: ConfirmResetFunction;
}

function writeLine(stream: NodeJS.WritableStream, line: string): void {
  stream.write(`${line}${NEWLINE_CHAR}`);
}

async function removeLocalConfigFile(
  configPath: string,
): Promise<"removed" | "already_absent"> {
  try {
    await fs.unlink(configPath);
    return "removed";
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code === FILE_NOT_FOUND_CODE) {
      return "already_absent";
    }
    throw error;
  }
}

export async function runPermaResetCommand(
  params: RunPermaResetCommandParams,
): Promise<number> {
  const existingConfig = await resolveOptionalEffectiveConfig({
    env: params.env,
    platform: params.platform,
    homeDir: params.homeDir,
  });
  if (existingConfig !== null) {
    verifyManagedRelayTarget(existingConfig, SUBCOMMAND_RESET);
  }

  if (!params.command.yes) {
    if (params.confirmReset !== undefined) {
      const confirmed = await params.confirmReset();
      if (!confirmed) {
        writeLine(
          params.io.stdout,
          "Reset cancelled. No remote Worker or local files were modified.",
        );
        return CLI_EXIT_OK;
      }
    } else {
      if (!params.io.isInteractive) {
        throw new CliUsageError(ERROR_MESSAGE_PERMA_RESET_NON_INTERACTIVE);
      }
      const confirmation = await promptYesNoConfirmation(
        params.io,
        PROMPT_PERMA_RESET_CONFIRM,
      );
      if (confirmation === "cancelled") {
        writeLine(
          params.io.stderr,
          "Reset cancelled. No remote Worker or local files were modified.",
        );
        return CLI_EXIT_ERROR;
      }
      if (confirmation !== "yes") {
        writeLine(
          params.io.stdout,
          "Reset cancelled. No remote Worker or local files were modified.",
        );
        return CLI_EXIT_OK;
      }
    }
  }

  const runWrangler = params.runWrangler ?? createDefaultWranglerRunner();
  const relayDir = await resolveRelayDirectory({ env: params.env });

  const authInfo = await ensureWranglerAuthenticated({
    runWrangler,
    relayDir,
    env: params.env,
    io: params.io,
    nonInteractiveErrorMessage: ERROR_MESSAGE_RESET_UNAUTHENTICATED_NON_INTERACTIVE,
    loginFailedErrorMessage: ERROR_MESSAGE_CLOUDFLARE_RESET_LOGIN_FAILED,
    verifyAccountAfterLogin: existingConfig?.accountId !== undefined,
  });
  if (existingConfig !== null) {
    verifyWranglerAccountMatch({
      ...(existingConfig.accountId !== undefined
        ? { expectedAccountId: existingConfig.accountId }
        : {}),
      reportedAccountIds: authInfo.accountIds,
      env: params.env,
      actionLabel: SUBCOMMAND_RESET,
    });
  }

  writeLine(
    params.io.stdout,
    `Removing remote Cloudflare Worker "${RELAY_WORKER_NAME}"...`,
  );

  const deleteResult = await runWrangler({
    args: [
      WRANGLER_SUBCOMMAND_DELETE,
      WRANGLER_FLAG_NAME,
      RELAY_WORKER_NAME,
      WRANGLER_FLAG_FORCE,
    ],
    cwd: relayDir,
    env: params.env,
    mode: "capture",
    io: params.io,
  });

  let remoteStatus: "deleted" | "already_absent";
  if (deleteResult.exitCode === CLI_EXIT_OK) {
    remoteStatus = "deleted";
  } else if (isWranglerWorkerNotFound(deleteResult)) {
    remoteStatus = "already_absent";
  } else {
    const cleanDetail = stripAnsiCodes(
      deleteResult.stderr.length > ZERO
        ? deleteResult.stderr
        : deleteResult.stdout,
    ).trim();
    const detailSuffix = cleanDetail.length > ZERO ? ` ${cleanDetail}` : "";
    throw new CliConfigError(
      `${ERROR_MESSAGE_RELAY_DELETE_FAILED}${detailSuffix}`,
    );
  }

  const configPath = resolveConfigFilePath({
    env: params.env,
    platform: params.platform,
    homeDir: params.homeDir,
  });
  const localStatus = await removeLocalConfigFile(configPath);

  writeLine(params.io.stdout, "");
  writeLine(
    params.io.stdout,
    formatPermaResetSummary({
      workerName: RELAY_WORKER_NAME,
      configPath,
      remoteStatus,
      localStatus,
    }),
  );

  return CLI_EXIT_OK;
}
