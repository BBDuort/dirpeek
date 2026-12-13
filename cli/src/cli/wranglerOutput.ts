import { NEWLINE_CHAR, ZERO } from "../constants.js";
import { buildRelayHttpBaseUrl } from "../relay/url.js";
import { CLI_EXIT_OK } from "./constants.js";
import {
  ANSI_CSI_PATTERN,
  ANSI_OSC_PATTERN,
  HTTPS_PROTOCOL,
  URL_TRAILING_PUNCTUATION_PATTERN,
  WORKERS_DEV_HOST_SUFFIX,
  WORKERS_DEV_URL_PATTERN,
  WRANGLER_NOT_AUTHENTICATED_PATTERN,
  WRANGLER_WORKER_NOT_FOUND_PATTERN,
} from "./setupConstants.js";
import type { WranglerRunResult } from "./types.js";

export function stripAnsiCodes(text: string): string {
  return text.replace(ANSI_OSC_PATTERN, "").replace(ANSI_CSI_PATTERN, "");
}

export function isWranglerAuthenticated(result: WranglerRunResult): boolean {
  if (result.exitCode !== CLI_EXIT_OK) {
    return false;
  }
  const combined = stripAnsiCodes(
    `${result.stdout}${NEWLINE_CHAR}${result.stderr}`,
  );
  return !WRANGLER_NOT_AUTHENTICATED_PATTERN.test(combined);
}

export function isWranglerWorkerNotFound(result: WranglerRunResult): boolean {
  if (result.exitCode === CLI_EXIT_OK) {
    return false;
  }
  const combined = stripAnsiCodes(
    `${result.stdout}${NEWLINE_CHAR}${result.stderr}`,
  );
  return WRANGLER_WORKER_NOT_FOUND_PATTERN.test(combined);
}

export function extractWorkersDevUrl(
  stdout: string,
  stderr: string = "",
): string | null {
  const cleanOutput = stripAnsiCodes(`${stdout}${NEWLINE_CHAR}${stderr}`);
  const matches = cleanOutput.match(WORKERS_DEV_URL_PATTERN);
  if (matches === null || matches.length === ZERO) {
    return null;
  }

  let resolvedUrl: string | null = null;
  for (const rawMatch of matches) {
    const trimmedCandidate = rawMatch.replace(
      URL_TRAILING_PUNCTUATION_PATTERN,
      "",
    );
    try {
      const parsed = new URL(trimmedCandidate);
      const lowerHost = parsed.hostname.toLowerCase();
      if (
        parsed.protocol !== HTTPS_PROTOCOL ||
        !lowerHost.endsWith(WORKERS_DEV_HOST_SUFFIX) ||
        lowerHost.length <= WORKERS_DEV_HOST_SUFFIX.length ||
        parsed.search.length > ZERO
      ) {
        continue;
      }
      resolvedUrl = buildRelayHttpBaseUrl(parsed.origin);
    } catch {
      continue;
    }
  }

  return resolvedUrl;
}
