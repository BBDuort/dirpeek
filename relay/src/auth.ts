import {
  AUTH_BEARER_PREFIX,
  HEADER_AUTHORIZATION,
  RELAY_SECRET_ENV_VAR,
} from "@dirpeek/shared";
import {
  HASH_ALGORITHM_SHA256,
  ONE,
  SHA256_BYTE_LENGTH,
  ZERO,
} from "./constants.js";
import type { RelayEnv } from "./types.js";

const textEncoder = new TextEncoder();

export function getConfiguredSecret(env: RelayEnv): string | null {
  const value = env[RELAY_SECRET_ENV_VAR];
  if (typeof value !== "string" || value.trim().length === ZERO) {
    return null;
  }
  return value;
}

export async function constantTimeEqual(
  candidate: string,
  expected: string,
): Promise<boolean> {
  if (candidate.length === ZERO || expected.length === ZERO) {
    return false;
  }

  const candidateDigestBuffer = await crypto.subtle.digest(
    HASH_ALGORITHM_SHA256,
    textEncoder.encode(candidate),
  );
  const expectedDigestBuffer = await crypto.subtle.digest(
    HASH_ALGORITHM_SHA256,
    textEncoder.encode(expected),
  );

  const candidateDigest = new Uint8Array(candidateDigestBuffer);
  const expectedDigest = new Uint8Array(expectedDigestBuffer);

  let diff = candidateDigest.byteLength ^ expectedDigest.byteLength;
  for (let index = ZERO; index < SHA256_BYTE_LENGTH; index += ONE) {
    const leftByte = candidateDigest[index] ?? ZERO;
    const rightByte = expectedDigest[index] ?? ZERO;
    diff |= leftByte ^ rightByte;
  }

  return diff === ZERO;
}

export function extractBearerToken(request: Request): string | null {
  const headerValue = request.headers.get(HEADER_AUTHORIZATION);
  if (headerValue === null || !headerValue.startsWith(AUTH_BEARER_PREFIX)) {
    return null;
  }
  const token = headerValue.slice(AUTH_BEARER_PREFIX.length);
  return token.length > ZERO ? token : null;
}

export function hasQueryParameters(url: URL): boolean {
  return url.search.length > ZERO;
}

function tryDecodePathSecret(rawPathSecret: string): string | null {
  try {
    const decoded = decodeURIComponent(rawPathSecret);
    return decoded.length > ZERO ? decoded : null;
  } catch {
    return null;
  }
}

export async function authenticateMcpRequest(
  request: Request,
  url: URL,
  env: RelayEnv,
  rawPathSecret: string | null,
): Promise<boolean> {
  const expectedSecret = getConfiguredSecret(env);
  if (expectedSecret === null || hasQueryParameters(url)) {
    return false;
  }

  if (rawPathSecret !== null) {
    const decodedPathSecret = tryDecodePathSecret(rawPathSecret);
    if (decodedPathSecret === null) {
      return false;
    }
    const pathMatches = await constantTimeEqual(
      decodedPathSecret,
      expectedSecret,
    );
    if (!pathMatches) {
      return false;
    }
    if (request.headers.get(HEADER_AUTHORIZATION) !== null) {
      const bearerToken = extractBearerToken(request);
      if (bearerToken === null) {
        return false;
      }
      return constantTimeEqual(bearerToken, expectedSecret);
    }
    return true;
  }

  const bearerToken = extractBearerToken(request);
  if (bearerToken === null) {
    return false;
  }
  return constantTimeEqual(bearerToken, expectedSecret);
}

export async function authenticateWsRequest(
  request: Request,
  url: URL,
  env: RelayEnv,
): Promise<boolean> {
  const expectedSecret = getConfiguredSecret(env);
  if (expectedSecret === null || hasQueryParameters(url)) {
    return false;
  }

  const bearerToken = extractBearerToken(request);
  if (bearerToken === null) {
    return false;
  }
  return constantTimeEqual(bearerToken, expectedSecret);
}
