import {
  AUTH_BEARER_PREFIX,
  HEADER_AUTHORIZATION,
  RELAY_MCP_PATH_PREFIX,
  RELAY_ROUTE_HEALTH,
  RELAY_ROUTE_WS,
  RELAY_SECRET_ENV_VAR,
} from "@dirpeek/shared";
import { ONE, POSIX_SEPARATOR, ZERO } from "../constants.js";
import {
  ERROR_MESSAGE_EMPTY_RELAY_SECRET,
  ERROR_MESSAGE_INVALID_RELAY_URL,
  ERROR_MESSAGE_RELAY_URL_CREDENTIALS_FORBIDDEN,
  ERROR_MESSAGE_RELAY_URL_MCP_PATH_FORBIDDEN,
  ERROR_MESSAGE_RELAY_URL_QUERY_FORBIDDEN,
  PROTOCOL_HTTP,
  PROTOCOL_HTTPS,
  PROTOCOL_WS,
  PROTOCOL_WSS,
  RELAY_MCP_PATH_SEGMENT,
} from "./constants.js";

function stripTrailingSlashes(pathname: string): string {
  let end = pathname.length;
  while (end > ZERO && pathname.charAt(end - ONE) === POSIX_SEPARATOR) {
    end -= ONE;
  }
  return pathname.slice(ZERO, end);
}

export function buildRelayWebSocketUrl(relayUrl: string): string {
  const trimmed = relayUrl.trim();
  if (trimmed.length === ZERO) {
    throw new Error(ERROR_MESSAGE_INVALID_RELAY_URL);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(ERROR_MESSAGE_INVALID_RELAY_URL);
  }

  if (parsed.protocol === PROTOCOL_HTTPS) {
    parsed.protocol = PROTOCOL_WSS;
  } else if (parsed.protocol === PROTOCOL_HTTP) {
    parsed.protocol = PROTOCOL_WS;
  } else if (
    parsed.protocol !== PROTOCOL_WS &&
    parsed.protocol !== PROTOCOL_WSS
  ) {
    throw new Error(ERROR_MESSAGE_INVALID_RELAY_URL);
  }

  if (parsed.username.length > ZERO || parsed.password.length > ZERO) {
    throw new Error(ERROR_MESSAGE_RELAY_URL_CREDENTIALS_FORBIDDEN);
  }

  if (parsed.search.length > ZERO) {
    throw new Error(ERROR_MESSAGE_RELAY_URL_QUERY_FORBIDDEN);
  }

  parsed.hash = "";
  const basePath = stripTrailingSlashes(parsed.pathname);
  const pathSegments = basePath.split(POSIX_SEPARATOR);
  for (const segment of pathSegments) {
    if (segment.toLowerCase() === RELAY_MCP_PATH_SEGMENT) {
      throw new Error(ERROR_MESSAGE_RELAY_URL_MCP_PATH_FORBIDDEN);
    }
  }
  parsed.pathname = basePath.endsWith(RELAY_ROUTE_WS)
    ? basePath
    : `${basePath}${RELAY_ROUTE_WS}`;

  return parsed.toString();
}

export function buildRelayHttpBaseUrl(relayUrl: string): string {
  const wsUrl = buildRelayWebSocketUrl(relayUrl);
  const parsed = new URL(wsUrl);
  parsed.protocol =
    parsed.protocol === PROTOCOL_WSS ? PROTOCOL_HTTPS : PROTOCOL_HTTP;
  const basePath = parsed.pathname.endsWith(RELAY_ROUTE_WS)
    ? parsed.pathname.slice(ZERO, parsed.pathname.length - RELAY_ROUTE_WS.length)
    : parsed.pathname;
  return `${parsed.origin}${stripTrailingSlashes(basePath)}`;
}

export function buildRelayMcpEndpointShape(relayUrl: string): string {
  return `${buildRelayHttpBaseUrl(relayUrl)}${RELAY_MCP_PATH_PREFIX}<${RELAY_SECRET_ENV_VAR}>`;
}

export function buildRelayStickyMcpUrl(
  relayUrl: string,
  secret: string,
): string {
  const trimmedSecret = secret.trim();
  if (trimmedSecret.length === ZERO) {
    throw new Error(ERROR_MESSAGE_EMPTY_RELAY_SECRET);
  }
  return `${buildRelayHttpBaseUrl(relayUrl)}${RELAY_MCP_PATH_PREFIX}${encodeURIComponent(trimmedSecret)}`;
}

export function buildRelayHealthUrl(relayUrl: string): string {
  return `${buildRelayHttpBaseUrl(relayUrl)}${RELAY_ROUTE_HEALTH}`;
}

export function buildRelayAuthHeaders(
  secret: string,
): Readonly<Record<string, string>> {
  if (secret.trim().length === ZERO) {
    throw new Error(ERROR_MESSAGE_EMPTY_RELAY_SECRET);
  }
  return {
    [HEADER_AUTHORIZATION]: `${AUTH_BEARER_PREFIX}${secret}`,
  };
}
