import { NEWLINE_CHAR, ZERO } from "../constants.js";
import { buildRelayStickyMcpUrl } from "../relay/url.js";
import { copyTextToClipboard } from "./clipboard.js";
import { runCloudflareSetup } from "./cloudflareSetup.js";
import {
  resolveConfigFilePath,
  resolveOptionalEffectiveConfig,
  saveStoredConfig,
} from "./config.js";
import {
  CLI_EXIT_ERROR,
  ERROR_MESSAGE_EMPTY_RELAY_URL_INPUT,
  ERROR_MESSAGE_EMPTY_SECRET_INPUT,
  ERROR_MESSAGE_PERMA_NON_INTERACTIVE_UNCONFIGURED,
  MESSAGE_PERMA_SETUP_CANCELLED,
  PERMA_SETUP_CHOICE_CREATE,
  PERMA_SETUP_CHOICE_EXISTING,
  PROMPT_EXISTING_SECRET,
  PROMPT_PERMA_SETUP_CHOICE,
  PROMPT_RELAY_URL,
} from "./constants.js";
import { CliConfigError, CliUsageError } from "./errors.js";
import {
  formatPermaExistingSummary,
  redactSecretFromText,
} from "./format.js";
import { runLatchCommand } from "./latchCommand.js";
import { createInteractivePrompt } from "./prompt.js";
import type {
  CliIo,
  ClipboardCopier,
  FetchFunction,
  PermaCommandOptions,
  RelayClientFactory,
  ResolvedDirpeekConfig,
  SignalRegistrar,
  SleepFunction,
  WranglerRunner,
} from "./types.js";

export interface RunPermaCommandParams {
  readonly command: PermaCommandOptions;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly io: CliIo;
  readonly registerSignalHandlers: SignalRegistrar;
  readonly runWrangler?: WranglerRunner;
  readonly createRelayClient?: RelayClientFactory;
  readonly fetchImpl?: FetchFunction;
  readonly copyToClipboard?: ClipboardCopier;
  readonly generateSecret?: () => string;
  readonly sleep?: SleepFunction;
}

type InteractiveSetupChoiceResult =
  | { readonly mode: "cancelled" }
  | { readonly mode: "create" }
  | { readonly mode: "existing"; readonly relayUrl: string; readonly secret: string };

function writeLine(stream: NodeJS.WritableStream, line: string): void {
  stream.write(`${line}${NEWLINE_CHAR}`);
}

async function promptForPermaSetupChoice(
  io: CliIo,
): Promise<InteractiveSetupChoiceResult> {
  writeLine(io.stdout, "No permanent Cloudflare relay is configured yet.");
  writeLine(io.stdout, "Choose how to set up dirpeek perma:");
  writeLine(
    io.stdout,
    `  ${PERMA_SETUP_CHOICE_CREATE}. Create a new private Cloudflare relay (recommended, free tier)`,
  );
  writeLine(
    io.stdout,
    `  ${PERMA_SETUP_CHOICE_EXISTING}. Connect an existing relay`,
  );

  const prompt = createInteractivePrompt(io);

  try {
    const choicePrompt = await prompt.ask(PROMPT_PERMA_SETUP_CHOICE);
    if (choicePrompt.cancelled) {
      return { mode: "cancelled" };
    }
    const rawChoice = choicePrompt.value.trim();
    const choice =
      rawChoice.length === ZERO ? PERMA_SETUP_CHOICE_CREATE : rawChoice;

    if (choice === PERMA_SETUP_CHOICE_CREATE) {
      return { mode: "create" };
    }

    if (choice === PERMA_SETUP_CHOICE_EXISTING) {
      const relayUrlPrompt = await prompt.ask(PROMPT_RELAY_URL);
      if (relayUrlPrompt.cancelled) {
        return { mode: "cancelled" };
      }
      const relayUrl = relayUrlPrompt.value.trim();
      if (relayUrl.length === ZERO) {
        throw new CliUsageError(ERROR_MESSAGE_EMPTY_RELAY_URL_INPUT);
      }

      const secretPrompt = await prompt.ask(PROMPT_EXISTING_SECRET);
      if (secretPrompt.cancelled) {
        return { mode: "cancelled" };
      }
      const secret = secretPrompt.value.trim();
      if (secret.length === ZERO) {
        throw new CliUsageError(ERROR_MESSAGE_EMPTY_SECRET_INPUT);
      }

      return { mode: "existing", relayUrl, secret };
    }

    throw new CliUsageError(
      `Invalid choice "${choice}". Enter ${PERMA_SETUP_CHOICE_CREATE} or ${PERMA_SETUP_CHOICE_EXISTING}.`,
    );
  } finally {
    prompt.close();
  }
}

export async function runPermaCommand(
  params: RunPermaCommandParams,
): Promise<number> {
  const existingConfig = await resolveOptionalEffectiveConfig({
    env: params.env,
    platform: params.platform,
    homeDir: params.homeDir,
  });

  const latchTarget = async (
    resolvedConfig?: ResolvedDirpeekConfig,
  ): Promise<number> =>
    runLatchCommand({
      command: {
        kind: "latch",
        ...(params.command.directory !== undefined
          ? { directory: params.command.directory }
          : {}),
      },
      cwd: params.cwd,
      env: params.env,
      platform: params.platform,
      homeDir: params.homeDir,
      io: params.io,
      registerSignalHandlers: params.registerSignalHandlers,
      ...(resolvedConfig !== undefined ? { config: resolvedConfig } : {}),
      ...(params.createRelayClient !== undefined
        ? { createRelayClient: params.createRelayClient }
        : {}),
      ...(params.copyToClipboard !== undefined
        ? { copyToClipboard: params.copyToClipboard }
        : {}),
    });

  if (existingConfig !== null) {
    return await latchTarget(existingConfig);
  }

  if (!params.io.isInteractive) {
    throw new CliConfigError(ERROR_MESSAGE_PERMA_NON_INTERACTIVE_UNCONFIGURED);
  }

  const selection = await promptForPermaSetupChoice(params.io);

  if (selection.mode === "cancelled") {
    writeLine(params.io.stderr, MESSAGE_PERMA_SETUP_CANCELLED);
    return CLI_EXIT_ERROR;
  }

  if (selection.mode === "create") {
    await runCloudflareSetup({
      env: params.env,
      platform: params.platform,
      homeDir: params.homeDir,
      io: params.io,
      ...(params.runWrangler !== undefined
        ? { runWrangler: params.runWrangler }
        : {}),
      ...(params.fetchImpl !== undefined ? { fetchImpl: params.fetchImpl } : {}),
      ...(params.copyToClipboard !== undefined
        ? { copyToClipboard: params.copyToClipboard }
        : {}),
      ...(params.generateSecret !== undefined
        ? { generateSecret: params.generateSecret }
        : {}),
      ...(params.sleep !== undefined ? { sleep: params.sleep } : {}),
    });

    writeLine(params.io.stdout, "");
    return await latchTarget();
  }

  const configPath = resolveConfigFilePath({
    env: params.env,
    platform: params.platform,
    homeDir: params.homeDir,
  });

  let savedConfig: ResolvedDirpeekConfig;
  try {
    const saved = await saveStoredConfig(
      configPath,
      {
        relayUrl: selection.relayUrl,
        secret: selection.secret,
      },
      params.platform,
    );
    savedConfig = {
      ...saved,
      configPath,
    };
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const safeMessage = redactSecretFromText(rawMessage, selection.secret);
    if (error instanceof CliUsageError) {
      throw new CliUsageError(safeMessage);
    }
    throw new CliConfigError(safeMessage);
  }

  const copyToClipboard = params.copyToClipboard ?? copyTextToClipboard;
  const stickyUrl = buildRelayStickyMcpUrl(
    savedConfig.relayUrl,
    savedConfig.secret,
  );
  const clipboardResult = await copyToClipboard(stickyUrl, {
    platform: params.platform,
    env: params.env,
  }).catch(() => ({ copied: false }));

  writeLine(params.io.stdout, "");
  writeLine(
    params.io.stdout,
    formatPermaExistingSummary({
      configPath,
      relayUrl: savedConfig.relayUrl,
      copiedToClipboard: clipboardResult.copied,
    }),
  );
  writeLine(params.io.stdout, "");

  return await latchTarget(savedConfig);
}
