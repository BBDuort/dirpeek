import path from "node:path";
import { NEWLINE_CHAR, ZERO } from "../constants.js";
import { createMcpDispatcher, type McpDispatcher } from "../mcp/dispatcher.js";
import { createRelayClient } from "../relay/client.js";
import { resolveEffectiveConfig } from "./config.js";
import {
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  FILE_NOT_FOUND_CODE,
  SIGNAL_SIGINT,
  SIGNAL_SIGTERM,
  STATUS_LABEL_CONNECTED,
  STATUS_LABEL_DISCONNECTED,
  STATUS_LABEL_ERROR,
  STATUS_LABEL_RECONNECT,
  STATUS_LABEL_REPLACED,
  STATUS_LABEL_UNLATCH,
} from "./constants.js";
import { CliConfigError } from "./errors.js";
import {
  formatAuditLine,
  formatStartupBanner,
  formatStatusLine,
  redactSecretFromText,
} from "./format.js";
import type {
  CliIo,
  LatchCommandOptions,
  RelayClientFactory,
  ResolvedDirpeekConfig,
  SignalRegistrar,
} from "./types.js";

export interface RunLatchCommandParams {
  readonly command: LatchCommandOptions;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly io: CliIo;
  readonly registerSignalHandlers: SignalRegistrar;
  readonly config?: ResolvedDirpeekConfig;
  readonly createRelayClient?: RelayClientFactory;
}

function writeLine(stream: NodeJS.WritableStream, line: string): void {
  stream.write(`${line}${NEWLINE_CHAR}`);
}

async function createDispatcherForTarget(
  targetDirectory: string,
): Promise<McpDispatcher> {
  try {
    return await createMcpDispatcher(targetDirectory);
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code === FILE_NOT_FOUND_CODE) {
      throw new CliConfigError(`Target directory not found: ${targetDirectory}`);
    }
    throw error;
  }
}

export async function runLatchCommand(
  params: RunLatchCommandParams,
): Promise<number> {
  const config =
    params.config ??
    (await resolveEffectiveConfig({
      env: params.env,
      platform: params.platform,
      homeDir: params.homeDir,
    }));

  const targetDirectory =
    params.command.directory !== undefined
      ? path.resolve(params.cwd, params.command.directory)
      : params.cwd;

  const dispatcher = await createDispatcherForTarget(targetDirectory);
  const buildRelayClient = params.createRelayClient ?? createRelayClient;

  return await new Promise<number>((resolve) => {
    let finished = false;
    let shuttingDown = false;
    let unsubscribeSignals: () => void = () => undefined;

    const finish = (exitCode: number): void => {
      if (finished) {
        return;
      }
      finished = true;
      unsubscribeSignals();
      resolve(exitCode);
    };

    const client = buildRelayClient({
      relayUrl: config.relayUrl,
      secret: config.secret,
      dispatcher,
      onConnected: () => {
        writeLine(
          params.io.stdout,
          formatStatusLine(STATUS_LABEL_CONNECTED, "Relay session active"),
        );
      },
      onDisconnected: (info) => {
        const reasonSuffix = info.reason.length > ZERO ? ` (${info.reason})` : "";
        writeLine(
          params.io.stderr,
          formatStatusLine(
            STATUS_LABEL_DISCONNECTED,
            redactSecretFromText(`code=${info.code}${reasonSuffix}`, config.secret),
          ),
        );
      },
      onReconnectScheduled: (info) => {
        writeLine(
          params.io.stderr,
          formatStatusLine(
            STATUS_LABEL_RECONNECT,
            `attempt=${info.attempt} in ${info.delayMs}ms`,
          ),
        );
      },
      onAuditEvent: (event) => {
        writeLine(params.io.stdout, redactSecretFromText(formatAuditLine(event), config.secret));
      },
      onReplaced: (info) => {
        if (shuttingDown || finished) {
          return;
        }
        writeLine(
          params.io.stdout,
          formatStatusLine(
            STATUS_LABEL_REPLACED,
            `Another dirpeek session latched onto the relay (close ${info.code}). Exiting cleanly.`,
          ),
        );
        finish(CLI_EXIT_OK);
      },
      onAuthFailed: (info) => {
        if (shuttingDown || finished) {
          return;
        }
        writeLine(
          params.io.stderr,
          formatStatusLine(
            STATUS_LABEL_ERROR,
            `${info.message}. Run "dirpeek init" or verify DIRPEEK_SECRET.`,
          ),
        );
        finish(CLI_EXIT_ERROR);
      },
      onError: (error) => {
        if (shuttingDown || finished) {
          return;
        }
        writeLine(
          params.io.stderr,
          formatStatusLine(
            STATUS_LABEL_ERROR,
            redactSecretFromText(error.message, config.secret),
          ),
        );
      },
    });

    writeLine(
      params.io.stdout,
      formatStartupBanner({
        canonicalRoot: dispatcher.canonicalRoot,
        relayUrl: config.relayUrl,
        wsUrl: client.wsUrl,
      }),
    );

    unsubscribeSignals = params.registerSignalHandlers((signal) => {
      if (shuttingDown || finished) {
        return;
      }
      shuttingDown = true;
      writeLine(
        params.io.stdout,
        formatStatusLine(
          STATUS_LABEL_UNLATCH,
          `Received ${signal}, unlatching ${dispatcher.canonicalRoot}...`,
        ),
      );
      void client.stop().finally(() => {
        writeLine(
          params.io.stdout,
          formatStatusLine(STATUS_LABEL_UNLATCH, "Unlatched cleanly."),
        );
        finish(CLI_EXIT_OK);
      });
    });

    client.start();
  });
}

export function createProcessSignalRegistrar(): SignalRegistrar {
  return (onSignal) => {
    const handleSigInt = (): void => onSignal(SIGNAL_SIGINT);
    const handleSigTerm = (): void => onSignal(SIGNAL_SIGTERM);
    process.on(SIGNAL_SIGINT, handleSigInt);
    process.on(SIGNAL_SIGTERM, handleSigTerm);
    return () => {
      process.off(SIGNAL_SIGINT, handleSigInt);
      process.off(SIGNAL_SIGTERM, handleSigTerm);
    };
  };
}
