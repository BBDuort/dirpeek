import { NEWLINE_CHAR, ZERO } from "../constants.js";
import { createRelayClient } from "../relay/client.js";
import {
  buildRelayMcpEndpointShape,
  buildRelayStickyMcpUrl,
} from "../relay/url.js";
import { copyTextToClipboard } from "./clipboard.js";
import { resolveEffectiveConfig } from "./config.js";
import {
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  SIGNAL_SIGINT,
  SIGNAL_SIGTERM,
  STATUS_LABEL_CONNECTED,
  STATUS_LABEL_COPY,
  STATUS_LABEL_DISCONNECTED,
  STATUS_LABEL_ERROR,
  STATUS_LABEL_RECONNECT,
  STATUS_LABEL_REPLACED,
  STATUS_LABEL_REVEAL,
  STATUS_LABEL_UNLATCH,
} from "./constants.js";
import {
  formatAuditLine,
  formatStartupBanner,
  formatStatusLine,
  redactSecretFromText,
} from "./format.js";
import { attachSessionHotkeys } from "./sessionHotkeys.js";
import type {
  CliIo,
  ClipboardCopier,
  LatchCommandOptions,
  RelayClientFactory,
  ResolvedDirpeekConfig,
  SignalRegistrar,
} from "./types.js";
import { createDispatcherForTarget } from "./workspaceTarget.js";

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
  readonly copyToClipboard?: ClipboardCopier;
}

function writeLine(stream: NodeJS.WritableStream, line: string): void {
  stream.write(`${line}${NEWLINE_CHAR}`);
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

  const dispatcher = await createDispatcherForTarget(params.cwd, params.command);
  const buildRelayClient = params.createRelayClient ?? createRelayClient;
  const copyToClipboard = params.copyToClipboard ?? copyTextToClipboard;
  const stickyMcpUrl = buildRelayStickyMcpUrl(config.relayUrl, config.secret);
  const redact = (text: string) => redactSecretFromText(text, config.secret);
  const mcpShape = redact(buildRelayMcpEndpointShape(config.relayUrl));

  return await new Promise<number>((resolve) => {
    let finished = false;
    let shuttingDown = false;
    let unsubscribeSignals: () => void = () => undefined;
    let detachHotkeys: () => void = () => undefined;

    const finish = (exitCode: number): void => {
      if (finished) {
        return;
      }
      finished = true;
      detachHotkeys();
      unsubscribeSignals();
      resolve(exitCode);
    };

    const client = buildRelayClient({
      relayUrl: config.relayUrl,
      secret: config.secret,
      dispatcher,
      workspaceExplicit: params.command.workspaceName !== undefined,
      onConnected: (workspaceName) => {
        writeLine(
          params.io.stdout,
          formatStatusLine(
            STATUS_LABEL_CONNECTED,
            `Relay session active (workspace: ${redact(workspaceName)})`,
          ),
        );
      },
      onDisconnected: (info) => {
        const reasonSuffix = info.reason.length > ZERO ? ` (${info.reason})` : "";
        writeLine(
          params.io.stderr,
          formatStatusLine(
            STATUS_LABEL_DISCONNECTED,
            redact(`code=${info.code}${reasonSuffix}`),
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
        writeLine(params.io.stdout, redact(formatAuditLine(event)));
      },
      onReplaced: (info) => {
        if (shuttingDown || finished) {
          return;
        }
        writeLine(
          params.io.stdout,
          formatStatusLine(
            STATUS_LABEL_REPLACED,
            `A newer session replaced this workspace (close ${info.code}). Exiting cleanly.`,
          ),
        );
        finish(CLI_EXIT_OK);
      },
      onWorkspaceConflict: ({ code, reason }) => {
        if (shuttingDown || finished) {
          return;
        }
        const guidance = reason.includes("--name") ? "" : " Choose another --name.";
        writeLine(
          params.io.stderr,
          formatStatusLine(
            STATUS_LABEL_ERROR,
            redact(`Workspace conflict (close ${code}). ${reason}${guidance}`),
          ),
        );
        finish(CLI_EXIT_ERROR);
      },
      onAuthFailed: (info) => {
        if (shuttingDown || finished) {
          return;
        }
        writeLine(
          params.io.stderr,
          formatStatusLine(
            STATUS_LABEL_ERROR,
            `${redact(info.message)}. Run "dirpeek init" or verify DIRPEEK_SECRET.`,
          ),
        );
        finish(CLI_EXIT_ERROR);
      },
      onRelayNotFound: (info) => {
        if (shuttingDown || finished) {
          return;
        }
        writeLine(
          params.io.stderr,
          formatStatusLine(
            STATUS_LABEL_ERROR,
            `${redact(info.message)}. Your Cloudflare relay Worker was not found — run "dirpeek perma reset" followed by "dirpeek perma" (or "dirpeek init").`,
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
            redact(error.message),
          ),
        );
      },
    });

    const triggerCleanShutdown = (signal: NodeJS.Signals): void => {
      if (shuttingDown || finished) {
        return;
      }
      shuttingDown = true;
      detachHotkeys();
      writeLine(
        params.io.stdout,
        formatStatusLine(
          STATUS_LABEL_UNLATCH,
          `Received ${signal}, unlatching ${redact(dispatcher.canonicalRoot)}...`,
        ),
      );
      void client.stop().finally(() => {
        writeLine(
          params.io.stdout,
          formatStatusLine(STATUS_LABEL_UNLATCH, "Unlatched cleanly."),
        );
        finish(CLI_EXIT_OK);
      });
    };

    writeLine(
      params.io.stdout,
      formatStartupBanner({
        canonicalRoot: dispatcher.canonicalRoot,
        workspaceName: dispatcher.workspaceName,
        relayUrl: config.relayUrl,
        wsUrl: client.wsUrl,
        redact,
      }),
    );

    unsubscribeSignals = params.registerSignalHandlers(triggerCleanShutdown);

    if (params.io.isInteractive) {
      detachHotkeys = attachSessionHotkeys({
        stdin: params.io.stdin,
        onCopy: () => {
          if (shuttingDown || finished) {
            return;
          }
          void copyToClipboard(stickyMcpUrl, {
            platform: params.platform,
            env: params.env,
          })
            .catch(() => ({ copied: false }))
            .then((result) => {
              if (shuttingDown || finished) {
                return;
              }
              if (result.copied) {
                writeLine(
                  params.io.stdout,
                  formatStatusLine(
                    STATUS_LABEL_COPY,
                    `Copied sticky MCP URL (${mcpShape}) to clipboard.`,
                  ),
                );
                return;
              }
              writeLine(
                params.io.stdout,
                formatStatusLine(
                  STATUS_LABEL_COPY,
                  "Clipboard unavailable on this system. Press [r] to reveal the full URL.",
                ),
              );
            });
        },
        onReveal: () => {
          if (shuttingDown || finished) {
            return;
          }
          writeLine(
            params.io.stdout,
            formatStatusLine(STATUS_LABEL_REVEAL, stickyMcpUrl),
          );
        },
        onInterrupt: () => {
          triggerCleanShutdown(SIGNAL_SIGINT);
        },
      });
    }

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
