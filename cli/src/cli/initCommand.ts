import readline from "node:readline/promises";
import { NEWLINE_CHAR, ZERO } from "../constants.js";
import {
  generateRelaySecret,
  resolveConfigFilePath,
  saveStoredConfig,
} from "./config.js";
import {
  CLI_EXIT_OK,
  ERROR_MESSAGE_EMPTY_RELAY_URL_INPUT,
  ERROR_MESSAGE_NON_INTERACTIVE_INIT_ARGS,
  PROMPT_RELAY_URL,
  PROMPT_SECRET,
} from "./constants.js";
import { CliUsageError } from "./errors.js";
import { formatInitSummary } from "./format.js";
import type { CliIo, InitCommandOptions } from "./types.js";

export interface RunInitCommandParams {
  readonly command: InitCommandOptions;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly io: CliIo;
}

function isTtyStream(stream: NodeJS.ReadableStream): boolean {
  return Boolean((stream as NodeJS.ReadStream).isTTY);
}

export async function runInitCommand(
  params: RunInitCommandParams,
): Promise<number> {
  let relayUrl = params.command.relayUrl?.trim();
  let secret = params.command.secret?.trim();
  let generatedSecret = params.command.generateSecret;

  const needsRelayUrl = relayUrl === undefined || relayUrl.length === ZERO;
  const needsSecret =
    !generatedSecret && (secret === undefined || secret.length === ZERO);

  if (needsRelayUrl || needsSecret) {
    if (!params.io.isInteractive) {
      throw new CliUsageError(ERROR_MESSAGE_NON_INTERACTIVE_INIT_ARGS);
    }

    const promptInterface = readline.createInterface({
      input: params.io.stdin,
      output: params.io.stdout,
      terminal: isTtyStream(params.io.stdin),
    });
    const lineIterator = promptInterface[Symbol.asyncIterator]();

    const askQuestion = async (promptText: string): Promise<string> => {
      params.io.stdout.write(promptText);
      const next = await lineIterator.next();
      return next.done ? "" : next.value;
    };

    try {
      if (needsRelayUrl) {
        const answer = (await askQuestion(PROMPT_RELAY_URL)).trim();
        if (answer.length === ZERO) {
          throw new CliUsageError(ERROR_MESSAGE_EMPTY_RELAY_URL_INPUT);
        }
        relayUrl = answer;
      }

      if (needsSecret) {
        const answer = (await askQuestion(PROMPT_SECRET)).trim();
        if (answer.length === ZERO) {
          secret = generateRelaySecret();
          generatedSecret = true;
        } else {
          secret = answer;
        }
      }
    } finally {
      promptInterface.close();
    }
  }

  if (generatedSecret && secret === undefined) {
    secret = generateRelaySecret();
  }

  const configPath = resolveConfigFilePath({
    env: params.env,
    platform: params.platform,
    homeDir: params.homeDir,
  });

  const saved = await saveStoredConfig(
    configPath,
    {
      relayUrl: relayUrl ?? "",
      secret: secret ?? "",
    },
    params.platform,
  );

  const summary = formatInitSummary({
    configPath,
    relayUrl: saved.relayUrl,
    generatedSecret,
  });
  params.io.stdout.write(`${summary}${NEWLINE_CHAR}`);
  return CLI_EXIT_OK;
}
