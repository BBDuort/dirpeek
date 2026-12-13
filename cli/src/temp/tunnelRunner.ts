import { spawn } from "node:child_process";
import { CliConfigError } from "../cli/errors.js";
import { STDIO_IGNORE, STDIO_PIPE } from "../cli/setupConstants.js";
import { stripAnsiCodes } from "../cli/wranglerOutput.js";
import { POSIX_SEPARATOR, UTF8_ENCODING, ZERO } from "../constants.js";
import {
  CLOUDFLARED_FLAG_NO_AUTOUPDATE,
  CLOUDFLARED_FLAG_URL,
  CLOUDFLARED_MAX_LOG_BUFFER_CHARS,
  CLOUDFLARED_OUTPUT_TAIL_MAX_CHARS,
  CLOUDFLARED_SHUTDOWN_TIMEOUT_MS,
  CLOUDFLARED_STARTUP_TIMEOUT_MS,
  CLOUDFLARED_SUBCOMMAND_TUNNEL,
  ERROR_MESSAGE_CLOUDFLARED_EARLY_EXIT,
  ERROR_MESSAGE_CLOUDFLARED_INVALID_LOCAL_URL,
  ERROR_MESSAGE_CLOUDFLARED_STARTUP_TIMEOUT,
  SIGNAL_SIGKILL,
} from "./cloudflaredConstants.js";
import type {
  QuickTunnelHandle,
  QuickTunnelRunner,
  QuickTunnelStartOptions,
  TunnelSpawnFunction,
} from "./cloudflaredTypes.js";
import { PROTOCOL_HTTP } from "../relay/constants.js";
import { LOCAL_MCP_LOOPBACK_HOST } from "./constants.js";
import { extractTryCloudflareUrl } from "./tunnelOutput.js";

function validateLoopbackBaseUrl(localBaseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(localBaseUrl);
  } catch {
    throw new CliConfigError(ERROR_MESSAGE_CLOUDFLARED_INVALID_LOCAL_URL);
  }

  if (
    parsed.protocol !== PROTOCOL_HTTP ||
    parsed.hostname !== LOCAL_MCP_LOOPBACK_HOST ||
    parsed.port.length === ZERO ||
    parsed.pathname !== POSIX_SEPARATOR ||
    parsed.search.length > ZERO ||
    parsed.hash.length > ZERO ||
    parsed.username.length > ZERO ||
    parsed.password.length > ZERO
  ) {
    throw new CliConfigError(ERROR_MESSAGE_CLOUDFLARED_INVALID_LOCAL_URL);
  }

  return parsed.origin;
}

function appendBoundedBuffer(
  existing: string,
  chunk: string,
  maxChars: number,
): string {
  const combined = existing + chunk;
  if (combined.length <= maxChars) {
    return combined;
  }
  return combined.slice(combined.length - maxChars);
}

function extractSanitizedTail(rawOutput: string): string {
  const clean = stripAnsiCodes(rawOutput).trim();
  if (clean.length <= CLOUDFLARED_OUTPUT_TAIL_MAX_CHARS) {
    return clean;
  }
  return clean.slice(clean.length - CLOUDFLARED_OUTPUT_TAIL_MAX_CHARS);
}

export function createQuickTunnelRunner(
  spawnFn: TunnelSpawnFunction = spawn,
): QuickTunnelRunner {
  return async (options: QuickTunnelStartOptions): Promise<QuickTunnelHandle> => {
    const normalizedLocalUrl = validateLoopbackBaseUrl(options.localBaseUrl);
    const startupTimeoutMs =
      options.startupTimeoutMs ?? CLOUDFLARED_STARTUP_TIMEOUT_MS;
    const shutdownTimeoutMs =
      options.shutdownTimeoutMs ?? CLOUDFLARED_SHUTDOWN_TIMEOUT_MS;

    return await new Promise<QuickTunnelHandle>((resolve, reject) => {
      const child = spawnFn(
        options.binaryPath,
        [
          CLOUDFLARED_SUBCOMMAND_TUNNEL,
          CLOUDFLARED_FLAG_URL,
          normalizedLocalUrl,
          CLOUDFLARED_FLAG_NO_AUTOUPDATE,
        ],
        {
          ...(options.env !== undefined ? { env: options.env } : {}),
          shell: false,
          stdio: [STDIO_IGNORE, STDIO_PIPE, STDIO_PIPE],
        },
      );

      let started = false;
      let startupSettled = false;
      let exited = false;
      let stopping = false;
      let stopPromise: Promise<void> | null = null;
      let combinedLogBuffer = "";
      let stderrLogBuffer = "";

      const terminateChild = (): Promise<void> => {
        if (stopPromise !== null) {
          return stopPromise;
        }
        stopping = true;
        if (exited) {
          stopPromise = Promise.resolve();
          return stopPromise;
        }

        stopPromise = new Promise<void>((resolveStop) => {
          let finished = false;
          const done = (): void => {
            if (finished) {
              return;
            }
            finished = true;
            clearTimeout(killTimer);
            child.removeListener("close", done);
            child.removeListener("exit", done);
            resolveStop();
          };

          child.once("close", done);
          child.once("exit", done);

          const killTimer = setTimeout(() => {
            try {
              child.kill(SIGNAL_SIGKILL);
            } catch {
              done();
              return;
            }
            done();
          }, shutdownTimeoutMs);

          try {
            child.kill();
          } catch {
            done();
          }
        });

        return stopPromise;
      };

      const failStartup = (error: Error): void => {
        if (startupSettled) {
          return;
        }
        startupSettled = true;
        clearTimeout(startupTimer);
        void terminateChild().finally(() => {
          reject(error);
        });
      };

      const succeedStartup = (publicUrl: string): void => {
        if (startupSettled) {
          return;
        }
        startupSettled = true;
        started = true;
        clearTimeout(startupTimer);
        resolve({
          publicUrl,
          stop: terminateChild,
        });
      };

      const handleOutputChunk = (
        chunk: Buffer | string,
        isStderr: boolean,
      ): void => {
        const text =
          typeof chunk === "string" ? chunk : chunk.toString(UTF8_ENCODING);
        combinedLogBuffer = appendBoundedBuffer(
          combinedLogBuffer,
          text,
          CLOUDFLARED_MAX_LOG_BUFFER_CHARS,
        );
        if (isStderr) {
          stderrLogBuffer = appendBoundedBuffer(
            stderrLogBuffer,
            text,
            CLOUDFLARED_MAX_LOG_BUFFER_CHARS,
          );
        }

        if (!startupSettled) {
          const foundUrl = extractTryCloudflareUrl(combinedLogBuffer);
          if (foundUrl !== null) {
            succeedStartup(foundUrl);
          }
        }
      };

      if (child.stdout !== null) {
        child.stdout.on("data", (chunk: Buffer | string) => {
          handleOutputChunk(chunk, false);
        });
      }

      if (child.stderr !== null) {
        child.stderr.on("data", (chunk: Buffer | string) => {
          handleOutputChunk(chunk, true);
        });
      }

      const startupTimer = setTimeout(() => {
        const tail = extractSanitizedTail(
          stderrLogBuffer.length > ZERO ? stderrLogBuffer : combinedLogBuffer,
        );
        const detail = tail.length > ZERO ? ` ${tail}` : "";
        failStartup(
          new CliConfigError(
            `${ERROR_MESSAGE_CLOUDFLARED_STARTUP_TIMEOUT}${detail}`,
          ),
        );
      }, startupTimeoutMs);

      child.once("error", (error) => {
        exited = true;
        if (!startupSettled) {
          failStartup(
            new CliConfigError(
              `Failed to launch cloudflared (${options.binaryPath}): ${error.message}`,
            ),
          );
          return;
        }
        if (started && !stopping) {
          options.onUnexpectedExit?.({
            exitCode: null,
            signal: null,
            stderrTail: error.message,
          });
        }
      });

      child.once("close", (code, signal) => {
        exited = true;
        if (!startupSettled) {
          const tail = extractSanitizedTail(
            stderrLogBuffer.length > ZERO ? stderrLogBuffer : combinedLogBuffer,
          );
          const exitSummary =
            code !== null
              ? `exit code ${code}`
              : signal !== null
                ? `signal ${signal}`
                : "unknown status";
          const detail = tail.length > ZERO ? `: ${tail}` : "";
          failStartup(
            new CliConfigError(
              `${ERROR_MESSAGE_CLOUDFLARED_EARLY_EXIT} (${exitSummary})${detail}`,
            ),
          );
          return;
        }
        if (started && !stopping) {
          options.onUnexpectedExit?.({
            exitCode: code,
            signal,
            stderrTail: extractSanitizedTail(
              stderrLogBuffer.length > ZERO ? stderrLogBuffer : combinedLogBuffer,
            ),
          });
        }
      });
    });
  };
}

export const startCloudflaredQuickTunnel: QuickTunnelRunner =
  createQuickTunnelRunner();
