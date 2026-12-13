import { ONE, ZERO } from "../constants.js";
import {
  MIN_RECONNECT_DELAY_MS,
  RELAY_RECONNECT_BACKOFF_MULTIPLIER,
  RELAY_RECONNECT_INITIAL_DELAY_MS,
  RELAY_RECONNECT_JITTER_RATIO,
  RELAY_RECONNECT_MAX_DELAY_MS,
  TWO,
} from "./constants.js";
import type { RelayBackoffConfig } from "./types.js";

export function computeReconnectDelayMs(
  attempt: number,
  config?: RelayBackoffConfig,
): number {
  const initialDelayMs = Math.max(
    MIN_RECONNECT_DELAY_MS,
    config?.initialDelayMs ?? RELAY_RECONNECT_INITIAL_DELAY_MS,
  );
  const maxDelayMs = Math.max(
    initialDelayMs,
    config?.maxDelayMs ?? RELAY_RECONNECT_MAX_DELAY_MS,
  );
  const multiplier = Math.max(
    ONE,
    config?.multiplier ?? RELAY_RECONNECT_BACKOFF_MULTIPLIER,
  );
  const jitterRatio = Math.min(
    ONE,
    Math.max(ZERO, config?.jitterRatio ?? RELAY_RECONNECT_JITTER_RATIO),
  );
  const random = config?.random ?? Math.random;

  const safeAttempt = Math.max(ZERO, attempt);
  const baseDelay = Math.min(
    maxDelayMs,
    initialDelayMs * multiplier ** safeAttempt,
  );
  if (jitterRatio === ZERO) {
    return Math.round(baseDelay);
  }

  const jitterOffset = (random() * TWO - ONE) * jitterRatio * baseDelay;
  return Math.min(
    maxDelayMs,
    Math.max(MIN_RECONNECT_DELAY_MS, Math.round(baseDelay + jitterOffset)),
  );
}
