import { Worker } from "node:worker_threads";
import {
  ERROR_MESSAGE_SEARCH_REGEX_TIMEOUT,
  ERROR_MESSAGE_SEARCH_REGEX_WORKER_FAILED,
  NEWLINE_CHAR,
  ONE,
  SEARCH_REGEX_FLAGS_DEFAULT,
  SEARCH_REGEX_FLAGS_IGNORE_CASE,
  SEARCH_REGEX_TIMEOUT_MS,
  ZERO,
} from "../constants.js";
import { ToolExecutionError } from "../errors.js";

const REGEX_WORKER_SCRIPT = [
  'const { parentPort, workerData } = require("node:worker_threads");',
  "const compiled = new RegExp(workerData.pattern, workerData.flags);",
  'parentPort.on("message", (request) => {',
  "  const matches = [];",
  "  const lines = request.lines;",
  "  for (let index = 0; index < lines.length; index += 1) {",
  "    compiled.lastIndex = 0;",
  "    if (compiled.test(lines[index])) {",
  "      matches.push(index);",
  "    }",
  "  }",
  "  parentPort.postMessage({ id: request.id, matches });",
  "});",
].join(NEWLINE_CHAR);

interface RegexWorkerResponse {
  readonly id: number;
  readonly matches: readonly number[];
}

export interface BoundedRegexMatcher {
  matchLines(lines: readonly string[]): Promise<readonly number[]>;
  close(): Promise<void>;
}

export function createBoundedRegexMatcher(
  pattern: string,
  timeoutMs: number = SEARCH_REGEX_TIMEOUT_MS,
  ignoreCase: boolean = false,
): BoundedRegexMatcher {
  const flags = ignoreCase
    ? SEARCH_REGEX_FLAGS_IGNORE_CASE
    : SEARCH_REGEX_FLAGS_DEFAULT;
  try {
    new RegExp(pattern, flags);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolExecutionError(`Invalid regex pattern: ${message}`);
  }

  const deadlineMs = Date.now() + timeoutMs;
  let worker: Worker | null = null;
  let nextRequestId = ZERO;
  let closed = false;

  async function terminateWorker(): Promise<void> {
    const active = worker;
    worker = null;
    if (active !== null) {
      await active.terminate().catch(() => undefined);
    }
  }

  function ensureWorker(): Worker {
    if (worker === null) {
      worker = new Worker(REGEX_WORKER_SCRIPT, {
        eval: true,
        workerData: { pattern, flags },
      });
    }
    return worker;
  }

  return {
    async matchLines(lines: readonly string[]): Promise<readonly number[]> {
      if (lines.length === ZERO) {
        return [];
      }
      if (closed) {
        throw new ToolExecutionError(ERROR_MESSAGE_SEARCH_REGEX_WORKER_FAILED);
      }

      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= ZERO) {
        await terminateWorker();
        throw new ToolExecutionError(ERROR_MESSAGE_SEARCH_REGEX_TIMEOUT);
      }

      const activeWorker = ensureWorker();
      nextRequestId += ONE;
      const requestId = nextRequestId;

      return await new Promise<readonly number[]>((resolve, reject) => {
        let settled = false;

        const cleanup = (): void => {
          clearTimeout(timer);
          activeWorker.off("message", onMessage);
          activeWorker.off("error", onError);
          activeWorker.off("exit", onExit);
        };

        const finishResolve = (matches: readonly number[]): void => {
          if (settled) {
            return;
          }
          settled = true;
          cleanup();
          resolve(matches);
        };

        const finishReject = (error: ToolExecutionError): void => {
          if (settled) {
            return;
          }
          settled = true;
          cleanup();
          void terminateWorker().finally(() => {
            reject(error);
          });
        };

        const onMessage = (message: RegexWorkerResponse): void => {
          if (message.id !== requestId) {
            return;
          }
          finishResolve(message.matches);
        };

        const onError = (): void => {
          finishReject(
            new ToolExecutionError(ERROR_MESSAGE_SEARCH_REGEX_WORKER_FAILED),
          );
        };

        const onExit = (): void => {
          finishReject(
            new ToolExecutionError(ERROR_MESSAGE_SEARCH_REGEX_WORKER_FAILED),
          );
        };

        const timer = setTimeout(() => {
          finishReject(
            new ToolExecutionError(ERROR_MESSAGE_SEARCH_REGEX_TIMEOUT),
          );
        }, remainingMs);

        activeWorker.on("message", onMessage);
        activeWorker.once("error", onError);
        activeWorker.once("exit", onExit);
        activeWorker.postMessage({ id: requestId, lines });
      });
    },

    async close(): Promise<void> {
      closed = true;
      await terminateWorker();
    },
  };
}
