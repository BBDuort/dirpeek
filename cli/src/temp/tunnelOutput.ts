import { RELAY_MCP_PATH_PREFIX } from "@dirpeek/shared";
import {
  HTTPS_PROTOCOL,
  URL_TRAILING_PUNCTUATION_PATTERN,
} from "../cli/setupConstants.js";
import { stripAnsiCodes } from "../cli/wranglerOutput.js";
import { ZERO } from "../constants.js";
import {
  TEMP_SESSION_TOKEN_PLACEHOLDER,
  TRYCLOUDFLARE_HOST_SUFFIX,
  TRYCLOUDFLARE_RESERVED_HOSTS,
  TRYCLOUDFLARE_URL_PATTERN,
} from "./cloudflaredConstants.js";

export function extractTryCloudflareUrl(output: string): string | null {
  const cleanOutput = stripAnsiCodes(output);
  const matches = cleanOutput.match(TRYCLOUDFLARE_URL_PATTERN);
  if (matches === null || matches.length === ZERO) {
    return null;
  }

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
        !lowerHost.endsWith(TRYCLOUDFLARE_HOST_SUFFIX) ||
        lowerHost.length <= TRYCLOUDFLARE_HOST_SUFFIX.length ||
        TRYCLOUDFLARE_RESERVED_HOSTS.has(lowerHost) ||
        parsed.search.length > ZERO
      ) {
        continue;
      }
      return parsed.origin;
    } catch {
      continue;
    }
  }

  return null;
}

export function buildTempMcpUrl(publicBaseUrl: string, token: string): string {
  const parsed = new URL(publicBaseUrl);
  return `${parsed.origin}${RELAY_MCP_PATH_PREFIX}${encodeURIComponent(token)}`;
}

export function buildTempMcpEndpointShape(publicBaseUrl: string): string {
  const parsed = new URL(publicBaseUrl);
  return `${parsed.origin}${RELAY_MCP_PATH_PREFIX}${TEMP_SESSION_TOKEN_PLACEHOLDER}`;
}
