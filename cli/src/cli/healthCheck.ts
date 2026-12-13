import { HTTP_STATUS_OK } from "@dirpeek/shared";
import { ONE } from "../constants.js";
import { buildRelayHealthUrl } from "../relay/url.js";
import { CliConfigError } from "./errors.js";
import {
  HEALTH_OK_FIELD,
  HTTP_METHOD_GET,
  SETUP_HEALTH_CHECK_MAX_ATTEMPTS,
  SETUP_HEALTH_CHECK_RETRY_DELAY_MS,
  SETUP_HEALTH_CHECK_TIMEOUT_MS,
} from "./setupConstants.js";
import type { FetchFunction, SleepFunction } from "./types.js";

export interface VerifyRelayHealthOptions {
  readonly relayUrl: string;
  readonly fetchImpl?: FetchFunction;
  readonly sleep?: SleepFunction;
  readonly maxAttempts?: number;
  readonly retryDelayMs?: number;
  readonly timeoutMs?: number;
}

export function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isHealthPayloadOk(payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return false;
  }
  return (payload as Record<string, unknown>)[HEALTH_OK_FIELD] === true;
}

export async function verifyRelayHealth(
  options: VerifyRelayHealthOptions,
): Promise<void> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const sleep = options.sleep ?? defaultSleep;
  const maxAttempts = options.maxAttempts ?? SETUP_HEALTH_CHECK_MAX_ATTEMPTS;
  const retryDelayMs =
    options.retryDelayMs ?? SETUP_HEALTH_CHECK_RETRY_DELAY_MS;
  const timeoutMs = options.timeoutMs ?? SETUP_HEALTH_CHECK_TIMEOUT_MS;
  const healthUrl = buildRelayHealthUrl(options.relayUrl);

  let lastFailure = "Unknown error";

  for (let attempt = ONE; attempt <= maxAttempts; attempt += ONE) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetchImpl(healthUrl, {
        method: HTTP_METHOD_GET,
        signal: controller.signal,
      });

      if (response.status === HTTP_STATUS_OK) {
        let parsedBody: unknown;
        try {
          parsedBody = await response.json();
        } catch {
          parsedBody = null;
        }
        if (isHealthPayloadOk(parsedBody)) {
          return;
        }
        lastFailure = "Relay health response body did not contain { ok: true }";
      } else {
        lastFailure = `Relay health check returned HTTP ${response.status}`;
      }
    } catch (error) {
      lastFailure =
        error instanceof Error ? error.message : String(error);
    } finally {
      clearTimeout(timer);
    }

    if (attempt < maxAttempts) {
      await sleep(retryDelayMs);
    }
  }

  throw new CliConfigError(
    `Relay health check failed at ${healthUrl}: ${lastFailure}`,
  );
}
