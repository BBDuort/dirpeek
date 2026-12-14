import os from "node:os";
import { RELAY_SECRET_ENV_VAR } from "@dirpeek/shared";
import { NEWLINE_CHAR } from "../constants.js";
import { parseCliArgs } from "./args.js";
import { CLI_EXIT_ERROR, CLI_EXIT_OK } from "./constants.js";
import {
  formatCommandMenuText,
  formatHelpText,
  formatInitHelpText,
  formatPermaHelpText,
  formatPermaResetHelpText,
  formatPermaRotateHelpText,
  formatPermaUpdateHelpText,
  formatSetupHelpText,
  formatTempHelpText,
  formatUrlHelpText,
  formatVersionText,
  redactSecretFromText,
} from "./format.js";
import { runInitCommand } from "./initCommand.js";
import { createProcessSignalRegistrar } from "./latchCommand.js";
import { runPermaCommand } from "./permaCommand.js";
import { runPermaResetCommand } from "./permaResetCommand.js";
import { runPermaRotateCommand } from "./permaRotateCommand.js";
import { runPermaUpdateCommand } from "./permaUpdateCommand.js";
import { runServeCommand } from "./serveCommand.js";
import { SERVE_HELP_TEXT } from "./serveConstants.js";
import { runSetupCommand } from "./setupCommand.js";
import { runTempCommand } from "./tempCommand.js";
import type { CliIo, CliRunDependencies } from "./types.js";
import { runUrlCommand } from "./urlCommand.js";

function createDefaultIo(): CliIo {
  return {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    isInteractive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  };
}

function writeLine(stream: NodeJS.WritableStream, text: string): void {
  stream.write(`${text}${NEWLINE_CHAR}`);
}

export async function runCli(
  argv: readonly string[],
  deps: CliRunDependencies = {},
): Promise<number> {
  const io = deps.io ?? createDefaultIo();
  const env = deps.env ?? process.env;
  const cwd = deps.cwd ?? process.cwd();
  const platform = deps.platform ?? process.platform;
  const arch = deps.arch ?? process.arch;
  const homeDir = deps.homeDir ?? os.homedir();
  const registerSignalHandlers =
    deps.registerSignalHandlers ?? createProcessSignalRegistrar();

  try {
    const command = parseCliArgs(argv);

    switch (command.kind) {
      case "menu": {
        writeLine(io.stdout, formatCommandMenuText());
        return CLI_EXIT_OK;
      }

      case "help": {
        writeLine(io.stdout, formatHelpText());
        return CLI_EXIT_OK;
      }

      case "init_help": {
        writeLine(io.stdout, formatInitHelpText());
        return CLI_EXIT_OK;
      }

      case "setup_help": {
        writeLine(io.stdout, formatSetupHelpText());
        return CLI_EXIT_OK;
      }

      case "temp_help": {
        writeLine(io.stdout, formatTempHelpText());
        return CLI_EXIT_OK;
      }

      case "serve_help": {
        writeLine(io.stdout, SERVE_HELP_TEXT);
        return CLI_EXIT_OK;
      }

      case "perma_help": {
        writeLine(io.stdout, formatPermaHelpText());
        return CLI_EXIT_OK;
      }

      case "perma_reset_help": {
        writeLine(io.stdout, formatPermaResetHelpText());
        return CLI_EXIT_OK;
      }

      case "perma_update_help": {
        writeLine(io.stdout, formatPermaUpdateHelpText());
        return CLI_EXIT_OK;
      }

      case "perma_rotate_help": {
        writeLine(io.stdout, formatPermaRotateHelpText());
        return CLI_EXIT_OK;
      }

      case "url_help": {
        writeLine(io.stdout, formatUrlHelpText());
        return CLI_EXIT_OK;
      }

      case "version": {
        writeLine(io.stdout, formatVersionText());
        return CLI_EXIT_OK;
      }

      case "init": {
        return await runInitCommand({
          command,
          env,
          platform,
          homeDir,
          io,
        });
      }

      case "setup": {
        return await runSetupCommand({
          env,
          platform,
          arch,
          homeDir,
          io,
          forceUpdate: command.update,
          ...(deps.ensureCloudflared !== undefined
            ? { ensureCloudflared: deps.ensureCloudflared }
            : {}),
          ...(deps.fetchImpl !== undefined
            ? { fetchImpl: deps.fetchImpl }
            : {}),
        });
      }

      case "temp": {
        return await runTempCommand({
          command,
          cwd,
          env,
          platform,
          arch,
          homeDir,
          io,
          registerSignalHandlers,
          ...(deps.ensureCloudflared !== undefined
            ? { ensureCloudflared: deps.ensureCloudflared }
            : {}),
          ...(deps.startQuickTunnel !== undefined
            ? { startQuickTunnel: deps.startQuickTunnel }
            : {}),
          ...(deps.fetchImpl !== undefined
            ? { fetchImpl: deps.fetchImpl }
            : {}),
          ...(deps.copyToClipboard !== undefined
            ? { copyToClipboard: deps.copyToClipboard }
            : {}),
          ...(deps.generateSecret !== undefined
            ? { generateSecret: deps.generateSecret }
            : {}),
        });
      }

      case "serve": {
        return await runServeCommand({
          command,
          cwd,
          env,
          platform,
          homeDir,
          io,
          registerSignalHandlers,
          copyToClipboard: deps.copyToClipboard,
          generateSecret: deps.generateSecret,
        });
      }

      case "perma": {
        return await runPermaCommand({
          command,
          cwd,
          env,
          platform,
          homeDir,
          io,
          registerSignalHandlers,
          ...(deps.runWrangler !== undefined
            ? { runWrangler: deps.runWrangler }
            : {}),
          ...(deps.createRelayClient !== undefined
            ? { createRelayClient: deps.createRelayClient }
            : {}),
          ...(deps.fetchImpl !== undefined
            ? { fetchImpl: deps.fetchImpl }
            : {}),
          ...(deps.copyToClipboard !== undefined
            ? { copyToClipboard: deps.copyToClipboard }
            : {}),
          ...(deps.generateSecret !== undefined
            ? { generateSecret: deps.generateSecret }
            : {}),
          ...(deps.sleep !== undefined ? { sleep: deps.sleep } : {}),
        });
      }

      case "perma_reset": {
        return await runPermaResetCommand({
          command,
          env,
          platform,
          homeDir,
          io,
          ...(deps.runWrangler !== undefined
            ? { runWrangler: deps.runWrangler }
            : {}),
          ...(deps.confirmReset !== undefined
            ? { confirmReset: deps.confirmReset }
            : {}),
        });
      }

      case "perma_update": {
        return await runPermaUpdateCommand({
          env,
          platform,
          homeDir,
          io,
          ...(deps.runWrangler !== undefined
            ? { runWrangler: deps.runWrangler }
            : {}),
          ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
          ...(deps.sleep !== undefined ? { sleep: deps.sleep } : {}),
        });
      }

      case "perma_rotate": {
        return await runPermaRotateCommand({
          command,
          env,
          platform,
          homeDir,
          io,
          ...(deps.runWrangler !== undefined
            ? { runWrangler: deps.runWrangler }
            : {}),
          ...(deps.confirmRotate !== undefined
            ? { confirmRotate: deps.confirmRotate }
            : {}),
          ...(deps.copyToClipboard !== undefined
            ? { copyToClipboard: deps.copyToClipboard }
            : {}),
          ...(deps.generateSecret !== undefined
            ? { generateSecret: deps.generateSecret }
            : {}),
        });
      }

      case "url": {
        return await runUrlCommand({
          command,
          env,
          platform,
          homeDir,
          io,
          ...(deps.copyToClipboard !== undefined
            ? { copyToClipboard: deps.copyToClipboard }
            : {}),
        });
      }
    }
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const envSecret = env[RELAY_SECRET_ENV_VAR] ?? "";
    const safeMessage = redactSecretFromText(rawMessage, envSecret);
    writeLine(io.stderr, `Error: ${safeMessage}`);
    return CLI_EXIT_ERROR;
  }
}
