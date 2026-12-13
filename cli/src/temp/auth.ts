import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { AUTH_BEARER_PREFIX } from "@dirpeek/shared";
import { UTF8_ENCODING, ZERO } from "../constants.js";
import {
  LOCAL_MCP_ERROR_EMPTY_TOKEN,
  LOCAL_MCP_HASH_ALGORITHM_SHA256,
  LOCAL_MCP_HEADER_AUTHORIZATION_LOWER,
  LOCAL_MCP_QUERY_SEPARATOR,
} from "./constants.js";

export function assertValidLocalSessionToken(token: string): string {
  if (typeof token !== "string" || token.trim().length === ZERO) {
    throw new Error(LOCAL_MCP_ERROR_EMPTY_TOKEN);
  }
  return token;
}

export function constantTimeTokenEqual(
  candidate: string,
  expected: string,
): boolean {
  if (candidate.length === ZERO || expected.length === ZERO) {
    return false;
  }

  const candidateDigest = createHash(LOCAL_MCP_HASH_ALGORITHM_SHA256)
    .update(candidate, UTF8_ENCODING)
    .digest();
  const expectedDigest = createHash(LOCAL_MCP_HASH_ALGORITHM_SHA256)
    .update(expected, UTF8_ENCODING)
    .digest();

  return (
    candidateDigest.byteLength === expectedDigest.byteLength &&
    timingSafeEqual(candidateDigest, expectedDigest)
  );
}

export function extractLocalBearerToken(
  headers: IncomingHttpHeaders,
): string | null {
  const headerValue = headers[LOCAL_MCP_HEADER_AUTHORIZATION_LOWER];
  if (typeof headerValue !== "string" || !headerValue.startsWith(AUTH_BEARER_PREFIX)) {
    return null;
  }
  const token = headerValue.slice(AUTH_BEARER_PREFIX.length);
  return token.length > ZERO ? token : null;
}

export function hasLocalQueryParameters(url: URL, rawUrl: string): boolean {
  return url.search.length > ZERO || rawUrl.includes(LOCAL_MCP_QUERY_SEPARATOR);
}

function tryDecodePathToken(rawPathToken: string): string | null {
  try {
    const decoded = decodeURIComponent(rawPathToken);
    return decoded.length > ZERO ? decoded : null;
  } catch {
    return null;
  }
}

export function authenticateLocalMcpRequest(
  headers: IncomingHttpHeaders,
  url: URL,
  rawUrl: string,
  expectedToken: string,
  rawPathToken: string | null,
): boolean {
  if (
    expectedToken.trim().length === ZERO ||
    hasLocalQueryParameters(url, rawUrl)
  ) {
    return false;
  }

  if (rawPathToken !== null) {
    const decodedPathToken = tryDecodePathToken(rawPathToken);
    if (decodedPathToken === null) {
      return false;
    }
    if (!constantTimeTokenEqual(decodedPathToken, expectedToken)) {
      return false;
    }
    if (headers[LOCAL_MCP_HEADER_AUTHORIZATION_LOWER] !== undefined) {
      const bearerToken = extractLocalBearerToken(headers);
      if (bearerToken === null) {
        return false;
      }
      return constantTimeTokenEqual(bearerToken, expectedToken);
    }
    return true;
  }

  const bearerToken = extractLocalBearerToken(headers);
  if (bearerToken === null) {
    return false;
  }
  return constantTimeTokenEqual(bearerToken, expectedToken);
}
