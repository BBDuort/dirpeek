import { NEWLINE_CHAR, ZERO } from "../constants.js";
import {
  generateRelaySecret,
  resolveConfigFilePath,
  saveStoredConfig,
} from "./config.js";
import {
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  ERROR_MESSAGE_EMPTY_RELAY_URL_INPUT,
  ERROR_MESSAGE_NON_INTERACTIVE_INIT_ARGS,
  MESSAGE_INIT_CANCELLED,
  PROMPT_RELAY_URL,
  PROMPT_SECRET,
} from "./constants.js";
import { CliUsageError } from "./errors.js";
import { formatInitSummary } from "./format.js";
import { createInteractivePrompt } from "./prompt.js";
import type { CliIo, InitCommandOptions } from "./types.js";

export interface RunInitCommandParams {
  readonly command: InitCommandOptions;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly io: CliIo;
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

    const prompt = createInteractivePrompt(params.io);

    try {
      if (needsRelayUrl) {
        const answerResult = await prompt.ask(PROMPT_RELAY_URL);
        if (answerResult.cancelled) {
          params.io.stderr.write(`${MESSAGE_INIT_CANCELLED}${NEWLINE_CHAR}`);
          return CLI_EXIT_ERROR;
        }
        const answer = answerResult.value.trim();
        if (answer.length === ZERO) {
          throw new CliUsageError(ERROR_MESSAGE_EMPTY_RELAY_URL_INPUT);
        }
        relayUrl = answer;
      }

      if (needsSecret) {
        const answerResult = await prompt.ask(PROMPT_SECRET);
        if (answerResult.cancelled) {
          params.io.stderr.write(`${MESSAGE_INIT_CANCELLED}${NEWLINE_CHAR}`);
          return CLI_EXIT_ERROR;
        }
        const answer = answerResult.value.trim();
        if (answer.length === ZERO) {
          secret = generateRelaySecret();
          generatedSecret = true;
        } else {
          secret = answer;
        }
      }
    } finally {
      prompt.close();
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
