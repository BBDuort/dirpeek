import fs from "node:fs/promises";
import readline from "node:readline/promises";
import { NEWLINE_CHAR, ZERO } from "../constants.js";
import { resolveConfigFilePath } from "./config.js";
import {
  CLI_EXIT_OK,
  CONFIRM_YES_LONG,
  CONFIRM_YES_SHORT,
  ERROR_MESSAGE_PERMA_RESET_NON_INTERACTIVE,
  FILE_NOT_FOUND_CODE,
  PROMPT_PERMA_RESET_CONFIRM,
} from "./constants.js";
import { CliConfigError, CliUsageError } from "./errors.js";
import { formatPermaResetSummary } from "./format.js";
import { resolveRelayDirectory } from "./relayLocator.js";
import {
  ERROR_MESSAGE_RELAY_DELETE_FAILED,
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

function isTtyStream(stream: NodeJS.ReadableStream): boolean {
  return Boolean((stream as NodeJS.ReadStream).isTTY);
}

async function promptResetConfirmation(io: CliIo): Promise<boolean> {
  const promptInterface = readline.createInterface({
    input: io.stdin,
    output: io.stdout,
    terminal: isTtyStream(io.stdin),
  });
  const lineIterator = promptInterface[Symbol.asyncIterator]();

  try {
    io.stdout.write(PROMPT_PERMA_RESET_CONFIRM);
    const next = await lineIterator.next();
    const answer = (next.done ? "" : next.value).trim().toLowerCase();
    return answer === CONFIRM_YES_SHORT || answer === CONFIRM_YES_LONG;
  } finally {
    promptInterface.close();
  }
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
  if (!params.command.yes) {
    let confirmed: boolean;
    if (params.confirmReset !== undefined) {
      confirmed = await params.confirmReset();
    } else {
      if (!params.io.isInteractive) {
        throw new CliUsageError(ERROR_MESSAGE_PERMA_RESET_NON_INTERACTIVE);
      }
      confirmed = await promptResetConfirmation(params.io);
    }

    if (!confirmed) {
      writeLine(
        params.io.stdout,
        "Reset cancelled. No remote Worker or local files were modified.",
      );
      return CLI_EXIT_OK;
    }
  }

  const runWrangler = params.runWrangler ?? createDefaultWranglerRunner();
  const relayDir = await resolveRelayDirectory({ env: params.env });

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
