import path from "node:path";
import { NEWLINE_CHAR, ZERO } from "../constants.js";
import { createMcpDispatcher, type McpDispatcher } from "../mcp/dispatcher.js";
import { ensureCloudflared } from "../temp/cloudflaredInstaller.js";
import type {
  EnsureCloudflaredFunction,
  QuickTunnelExitInfo,
  QuickTunnelHandle,
  QuickTunnelRunner,
} from "../temp/cloudflaredTypes.js";
import { LOCAL_MCP_EPHEMERAL_PORT } from "../temp/constants.js";
import { createLocalMcpHttpServer } from "../temp/server.js";
import {
  buildTempMcpEndpointShape,
  buildTempMcpUrl,
} from "../temp/tunnelOutput.js";
import { startCloudflaredQuickTunnel } from "../temp/tunnelRunner.js";
import { copyTextToClipboard } from "./clipboard.js";
import { generateRelaySecret } from "./config.js";
import {
  CLI_EXIT_ERROR,
  CLI_EXIT_OK,
  FILE_NOT_FOUND_CODE,
  SIGNAL_SIGINT,
  STATUS_LABEL_COPY,
  STATUS_LABEL_ERROR,
  STATUS_LABEL_REVEAL,
  STATUS_LABEL_UNLATCH,
} from "./constants.js";
import { CliConfigError } from "./errors.js";
import {
  formatAuditLine,
  formatStatusLine,
  formatTempStartupBanner,
  redactSecretFromText,
} from "./format.js";
import { attachSessionHotkeys } from "./sessionHotkeys.js";
import type {
  CliIo,
  ClipboardCopier,
  FetchFunction,
  SignalRegistrar,
  TempCommandOptions,
} from "./types.js";

export interface RunTempCommandParams {
  readonly command: TempCommandOptions;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly arch: NodeJS.Architecture;
  readonly homeDir: string;
  readonly io: CliIo;
  readonly registerSignalHandlers: SignalRegistrar;
  readonly ensureCloudflared?: EnsureCloudflaredFunction;
  readonly startQuickTunnel?: QuickTunnelRunner;
  readonly fetchImpl?: FetchFunction;
  readonly copyToClipboard?: ClipboardCopier;
  readonly generateSecret?: () => string;
}

function writeLine(stream: NodeJS.WritableStream, line: string): void {
  stream.write(`${line}${NEWLINE_CHAR}`);
}

function redactSessionToken(text: string, token: string): string {
  const encodedToken = encodeURIComponent(token);
  const firstPass = redactSecretFromText(text, token);
  if (encodedToken === token) {
    return firstPass;
  }
  return redactSecretFromText(firstPass, encodedToken);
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

function formatUnexpectedExitMessage(
  info: QuickTunnelExitInfo,
  token: string,
): string {
  const statusPart =
    info.exitCode !== null
      ? `exit code ${info.exitCode}`
      : info.signal !== null
        ? `signal ${info.signal}`
        : "unknown status";
  const detail =
    info.stderrTail.length > ZERO
      ? `: ${redactSessionToken(info.stderrTail, token)}`
      : "";
  return `Temporary tunnel exited unexpectedly (${statusPart})${detail}`;
}

export async function runTempCommand(
  params: RunTempCommandParams,
): Promise<number> {
  const targetDirectory =
    params.command.directory !== undefined
      ? path.resolve(params.cwd, params.command.directory)
      : params.cwd;

  const dispatcher = await createDispatcherForTarget(targetDirectory);

  const ensureBinary = params.ensureCloudflared ?? ensureCloudflared;
  const startTunnel = params.startQuickTunnel ?? startCloudflaredQuickTunnel;
  const copyToClipboard = params.copyToClipboard ?? copyTextToClipboard;
  const generateSecret = params.generateSecret ?? generateRelaySecret;

  const resolvedBinary = await ensureBinary({
    env: params.env,
    platform: params.platform,
    arch: params.arch,
    homeDir: params.homeDir,
    ...(params.fetchImpl !== undefined ? { fetchImpl: params.fetchImpl } : {}),
    onStatus: (message) => {
      writeLine(params.io.stdout, message);
    },
  });

  const sessionToken = generateSecret();
  let shuttingDown = false;
  let finished = false;

  const localServer = createLocalMcpHttpServer({
    dispatcher,
    token: sessionToken,
    port: LOCAL_MCP_EPHEMERAL_PORT,
    onAuditEvent: (event) => {
      writeLine(
        params.io.stdout,
        redactSessionToken(formatAuditLine(event), sessionToken),
      );
    },
    onError: (error) => {
      if (shuttingDown || finished) {
        return;
      }
      writeLine(
        params.io.stderr,
        formatStatusLine(
          STATUS_LABEL_ERROR,
          redactSessionToken(error.message, sessionToken),
        ),
      );
    },
  });

  const endpoint = await localServer.start();

  let earlyUnexpectedExit: QuickTunnelExitInfo | null = null;
  let handleUnexpectedExit: ((info: QuickTunnelExitInfo) => void) | null = null;
  let tunnel: QuickTunnelHandle;

  try {
    tunnel = await startTunnel({
      binaryPath: resolvedBinary.binaryPath,
      localBaseUrl: endpoint.baseUrl,
      env: params.env,
      onUnexpectedExit: (info) => {
        if (handleUnexpectedExit !== null) {
          handleUnexpectedExit(info);
        } else {
          earlyUnexpectedExit = info;
        }
      },
    });
  } catch (error) {
    await localServer.stop().catch(() => undefined);
    const rawMessage = error instanceof Error ? error.message : String(error);
    throw new CliConfigError(redactSessionToken(rawMessage, sessionToken));
  }

  let publicMcpUrl: string;
  let copiedToClipboard: boolean;
  try {
    publicMcpUrl = buildTempMcpUrl(tunnel.publicUrl, sessionToken);
    const clipboardResult = await copyToClipboard(publicMcpUrl, {
      platform: params.platform,
      env: params.env,
    });
    copiedToClipboard = clipboardResult.copied;
  } catch (error) {
    await Promise.allSettled([tunnel.stop(), localServer.stop()]);
    const rawMessage = error instanceof Error ? error.message : String(error);
    throw new CliConfigError(redactSessionToken(rawMessage, sessionToken));
  }

  const mcpShape = buildTempMcpEndpointShape(tunnel.publicUrl);

  writeLine(
    params.io.stdout,
    formatTempStartupBanner({
      canonicalRoot: dispatcher.canonicalRoot,
      publicBaseUrl: tunnel.publicUrl,
      publicMcpUrl,
      copiedToClipboard,
      reveal: params.command.reveal,
    }),
  );

  return await new Promise<number>((resolve) => {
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

    const stopAllAndFinish = (exitCode: number, afterStopMessage?: string): void => {
      detachHotkeys();
      void Promise.allSettled([tunnel.stop(), localServer.stop()]).finally(() => {
        if (afterStopMessage !== undefined) {
          writeLine(
            params.io.stdout,
            formatStatusLine(STATUS_LABEL_UNLATCH, afterStopMessage),
          );
        }
        finish(exitCode);
      });
    };

    const triggerCleanShutdown = (signal: NodeJS.Signals): void => {
      if (shuttingDown || finished) {
        return;
      }
      shuttingDown = true;
      writeLine(
        params.io.stdout,
        formatStatusLine(
          STATUS_LABEL_UNLATCH,
          `Received ${signal}, closing temporary tunnel and unlatching ${dispatcher.canonicalRoot}...`,
        ),
      );
      stopAllAndFinish(
        CLI_EXIT_OK,
        "Temporary link closed and unlatched cleanly.",
      );
    };

    handleUnexpectedExit = (info: QuickTunnelExitInfo): void => {
      if (shuttingDown || finished) {
        return;
      }
      shuttingDown = true;
      writeLine(
        params.io.stderr,
        formatStatusLine(
          STATUS_LABEL_ERROR,
          formatUnexpectedExitMessage(info, sessionToken),
        ),
      );
      stopAllAndFinish(CLI_EXIT_ERROR);
    };

    unsubscribeSignals = params.registerSignalHandlers(triggerCleanShutdown);

    if (earlyUnexpectedExit !== null) {
      handleUnexpectedExit(earlyUnexpectedExit);
      return;
    }

    if (params.io.isInteractive) {
      detachHotkeys = attachSessionHotkeys({
        stdin: params.io.stdin,
        onCopy: () => {
          if (shuttingDown || finished) {
            return;
          }
          void copyToClipboard(publicMcpUrl, {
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
                    `Copied one-time MCP URL (${mcpShape}) to clipboard.`,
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
            formatStatusLine(STATUS_LABEL_REVEAL, publicMcpUrl),
          );
        },
        onInterrupt: () => {
          triggerCleanShutdown(SIGNAL_SIGINT);
        },
      });
    }
  });
}
