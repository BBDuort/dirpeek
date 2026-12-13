import {
  SECRET_DENIED_DIRECTORIES,
  SECRET_DENIED_EXACT_NAMES,
  SECRET_DENIED_PREFIXES,
  SECRET_DENIED_SUFFIXES,
} from "@dirpeek/shared";
import { POSIX_SEPARATOR } from "../constants.js";
import { toPosixRelativePath } from "./pathGuard.js";

const DENIED_DIRECTORY_SET: ReadonlySet<string> = new Set(SECRET_DENIED_DIRECTORIES);
const DENIED_EXACT_NAME_SET: ReadonlySet<string> = new Set(SECRET_DENIED_EXACT_NAMES);

export function isSecretSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  if (lower === "") {
    return false;
  }
  if (DENIED_DIRECTORY_SET.has(lower)) {
    return true;
  }
  if (DENIED_EXACT_NAME_SET.has(lower)) {
    return true;
  }
  for (const prefix of SECRET_DENIED_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return true;
    }
  }
  for (const suffix of SECRET_DENIED_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      return true;
    }
  }
  return false;
}

export function isSecretDeniedPath(relativePosixPath: string): boolean {
  const normalized = toPosixRelativePath(relativePosixPath);
  if (normalized === "") {
    return false;
  }
  const segments = normalized.split(POSIX_SEPARATOR);
  for (const segment of segments) {
    if (isSecretSegment(segment)) {
      return true;
    }
  }
  return false;
}
