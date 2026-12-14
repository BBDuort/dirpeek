import path from "node:path";
import { RELAY_MCP_PATH_PREFIX } from "@dirpeek/shared";
import { NEWLINE_CHAR, ROOT_RELATIVE_PATH } from "../constants.js";
import { createMcpDispatcher } from "../mcp/dispatcher.js";
import { LOCAL_MCP_LOOPBACK_HOST } from "../temp/constants.js";
import { createLocalMcpHttpServer } from "../temp/server.js";
import { copyTextToClipboard } from "./clipboard.js";
import {
  CLI_EXIT_OK,
  STATUS_LABEL_COPY,
  STATUS_LABEL_ERROR,
  STATUS_LABEL_REVEAL,
  STATUS_LABEL_UNLATCH,
} from "./constants.js";
import { CliConfigError } from "./errors.js";
import { formatAuditLine, formatStatusLine } from "./format.js";
import {
  SERVE_BIND_BUSY,
  SERVE_BIND_DENIED,
  SERVE_BIND_FAILED,
  SERVE_BIND_HINT,
  SERVE_COPY_FAILED,
  SERVE_COPY_SUCCESS,
  SERVE_DIRECTORY_ERROR,
  SERVE_PORT_BUSY_CODE,
  SERVE_PORT_DENIED_CODE,
  SERVE_STOPPED,
  SERVE_TOKEN_PLACEHOLDER,
} from "./serveConstants.js";
import { createServeRedactor, formatServeBanner } from "./serveFormat.js";
import { resolveServeCredential } from "./serveToken.js";
import { attachSessionHotkeys } from "./sessionHotkeys.js";
import type { CliIo, ClipboardCopier, ServeCommandOptions, SignalRegistrar } from "./types.js";

export interface RunServeCommandParams {
  readonly command: ServeCommandOptions;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly io: CliIo;
  readonly registerSignalHandlers: SignalRegistrar;
  readonly copyToClipboard?: ClipboardCopier;
  readonly generateSecret?: () => string;
}

function bindingError(error: NodeJS.ErrnoException, port: number): CliConfigError {
  const reason = error.code === SERVE_PORT_BUSY_CODE
    ? SERVE_BIND_BUSY
    : error.code === SERVE_PORT_DENIED_CODE
      ? SERVE_BIND_DENIED
      : SERVE_BIND_FAILED;
  return new CliConfigError(`${LOCAL_MCP_LOOPBACK_HOST}:${port} ${reason} ${SERVE_BIND_HINT}`);
}

export async function runServeCommand(params: RunServeCommandParams): Promise<number> {
  const { command, io, platform, env } = params;
  const root = path.resolve(params.cwd, command.directory ?? ROOT_RELATIVE_PATH);
  const dispatcher = await createMcpDispatcher(root).catch(() => {
    throw new CliConfigError(SERVE_DIRECTORY_ERROR);
  });
  const { token, filePath, isTokenCurrent } = await resolveServeCredential(params);
  const redact = createServeRedactor(token);
  const print = (line: string): void => {
    io.stdout.write(`${line}${NEWLINE_CHAR}`);
  };
  const server = createLocalMcpHttpServer({
    dispatcher,
    port: command.port,
    token,
    isTokenCurrent,
    onAuditEvent: (event) => print(redact(formatAuditLine(event))),
    onError: (error) => {
      io.stderr.write(`${formatStatusLine(STATUS_LABEL_ERROR, redact(error.message))}${NEWLINE_CHAR}`);
    },
  });

  const endpoint = await server.start().catch((error: NodeJS.ErrnoException) => {
    throw bindingError(error, command.port);
  });
  const prefix = `${command.publicUrl ?? endpoint.baseUrl}${RELAY_MCP_PATH_PREFIX}`;
  const url = prefix + encodeURIComponent(token);
  const maskedUrl = redact(prefix) + SERVE_TOKEN_PLACEHOLDER;
  const copy = async (): Promise<boolean> => {
    try {
      const copier = params.copyToClipboard ?? copyTextToClipboard;
      return (await copier(url, { platform, env })).copied;
    } catch {
      return false;
    }
  };

  let detach: (() => void) | undefined;
  let unsubscribe: (() => void) | undefined;
  let stopping = false;
  try {
    const shutdown = new Promise<void>((resolve) => {
      const stop = (): void => {
        stopping = true;
        resolve();
      };
      unsubscribe = params.registerSignalHandlers(stop);
      if (io.isInteractive) {
        detach = attachSessionHotkeys({
          stdin: io.stdin,
          onInterrupt: stop,
          onReveal: () => {
            if (!stopping) {
              print(formatStatusLine(STATUS_LABEL_REVEAL, url));
            }
          },
          onCopy: async () => {
            if (stopping) {
              return;
            }
            const copied = await copy();
            if (!stopping) {
              const status = copied ? `${SERVE_COPY_SUCCESS} ${maskedUrl}` : SERVE_COPY_FAILED;
              print(formatStatusLine(STATUS_LABEL_COPY, status));
            }
          },
        });
      }
    });
    const copied = await Promise.race([copy(), shutdown]);
    if (copied !== undefined && !stopping) {
      print(formatServeBanner({
        root: dispatcher.canonicalRoot,
        endpoint,
        maskedUrl,
        copied,
        filePath,
        revealedUrl: command.reveal ? url : undefined,
        redact,
      }));
      await shutdown;
    }
  } catch (error) {
    throw new CliConfigError(redact(error instanceof Error ? error.message : String(error)));
  } finally {
    stopping = true;
    try {
      detach?.();
    } finally {
      await server.stop().finally(() => unsubscribe?.());
    }
  }
  print(formatStatusLine(STATUS_LABEL_UNLATCH, SERVE_STOPPED));
  return CLI_EXIT_OK;
}
