import os from "node:os";
import { RELAY_SECRET_ENV_VAR } from "@dirpeek/shared";
import { NEWLINE_CHAR } from "../constants.js";
import { parseCliArgs } from "./args.js";
import { CLI_EXIT_ERROR, CLI_EXIT_OK } from "./constants.js";
import {
  formatHelpText,
  formatInitHelpText,
  formatSetupHelpText,
  formatUrlHelpText,
  formatVersionText,
  redactSecretFromText,
} from "./format.js";
import { runInitCommand } from "./initCommand.js";
import {
  createProcessSignalRegistrar,
  runLatchCommand,
} from "./latchCommand.js";
import { runSetupCommand } from "./setupCommand.js";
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
  const homeDir = deps.homeDir ?? os.homedir();
  const registerSignalHandlers =
    deps.registerSignalHandlers ?? createProcessSignalRegistrar();

  try {
    const command = parseCliArgs(argv);

    switch (command.kind) {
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
          homeDir,
          io,
          ...(deps.runWrangler !== undefined
            ? { runWrangler: deps.runWrangler }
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

      case "latch": {
        return await runLatchCommand({
          command,
          cwd,
          env,
          platform,
          homeDir,
          io,
          registerSignalHandlers,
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
