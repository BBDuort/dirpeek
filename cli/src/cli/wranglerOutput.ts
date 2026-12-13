import { NEWLINE_CHAR, ONE, ZERO } from "../constants.js";
import { buildRelayHttpBaseUrl } from "../relay/url.js";
import { CLI_EXIT_OK } from "./constants.js";
import {
  ANSI_CSI_PATTERN,
  ANSI_OSC_PATTERN,
  CLOUDFLARE_ACCOUNT_ID_EXACT_PATTERN,
  ENV_VAR_CLOUDFLARE_ACCOUNT_ID,
  HTTPS_PROTOCOL,
  SINGLE_ACCOUNT_COUNT,
  URL_TRAILING_PUNCTUATION_PATTERN,
  WORKERS_DEV_HOST_SUFFIX,
  WORKERS_DEV_URL_PATTERN,
  WRANGLER_NOT_AUTHENTICATED_PATTERN,
  WRANGLER_WHOAMI_ACCOUNT_ID_LINE_PATTERN,
  WRANGLER_WHOAMI_TABLE_COLUMN_SPLIT_PATTERN,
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

export function extractWranglerAccountIds(
  result: WranglerRunResult,
): readonly string[] {
  const combined = stripAnsiCodes(
    `${result.stdout}${NEWLINE_CHAR}${result.stderr}`,
  );
  const found: string[] = [];
  const seen = new Set<string>();

  const recordId = (candidate: string): void => {
    const normalized = candidate.trim().toLowerCase();
    if (
      CLOUDFLARE_ACCOUNT_ID_EXACT_PATTERN.test(normalized) &&
      !seen.has(normalized)
    ) {
      seen.add(normalized);
      found.push(normalized);
    }
  };

  for (const line of combined.split(NEWLINE_CHAR)) {
    const columns = line.split(WRANGLER_WHOAMI_TABLE_COLUMN_SPLIT_PATTERN);
    if (columns.length > ONE) {
      for (const column of columns) {
        recordId(column);
      }
    }
  }

  const lineRegex = new RegExp(
    WRANGLER_WHOAMI_ACCOUNT_ID_LINE_PATTERN.source,
    WRANGLER_WHOAMI_ACCOUNT_ID_LINE_PATTERN.flags,
  );
  let match = lineRegex.exec(combined);
  while (match !== null) {
    const captured = match[ONE];
    if (captured !== undefined) {
      recordId(captured);
    }
    match = lineRegex.exec(combined);
  }

  return found;
}

export function resolveSingleWranglerAccountId(
  result: WranglerRunResult,
  env?: NodeJS.ProcessEnv,
): string | undefined {
  const accountIds = extractWranglerAccountIds(result);
  const rawEnvAccount = env?.[ENV_VAR_CLOUDFLARE_ACCOUNT_ID];
  if (typeof rawEnvAccount === "string") {
    const normalizedEnvAccount = rawEnvAccount.trim().toLowerCase();
    if (CLOUDFLARE_ACCOUNT_ID_EXACT_PATTERN.test(normalizedEnvAccount)) {
      if (
        accountIds.length === ZERO ||
        accountIds.includes(normalizedEnvAccount)
      ) {
        return normalizedEnvAccount;
      }
    }
  }

  if (accountIds.length === SINGLE_ACCOUNT_COUNT) {
    return accountIds[ZERO];
  }
  return undefined;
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
