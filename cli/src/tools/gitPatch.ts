import {
  CARRIAGE_RETURN_CHAR,
  DIFF_GIT_HEADER_PREFIX,
  ESCAPE_HEX_SLICE_LENGTH,
  ESCAPE_OCTAL_SLICE_LENGTH,
  ESCAPE_UNICODE4_SLICE_LENGTH,
  ESCAPE_UNICODE8_SLICE_LENGTH,
  GIT_DIFF_BINARY_FILES_PREFIX,
  GIT_DIFF_BINARY_PATCH_LINE,
  GIT_DIFF_COPY_FROM_PREFIX,
  GIT_DIFF_COPY_TO_PREFIX,
  GIT_DIFF_DEV_NULL_PATH,
  GIT_DIFF_DST_PREFIX,
  GIT_DIFF_ESCAPE_CHAR,
  GIT_DIFF_HUNK_HEADER_PREFIX,
  GIT_DIFF_NEW_FILE_PREFIX,
  GIT_DIFF_OLD_FILE_PREFIX,
  GIT_DIFF_QUOTE_CHAR,
  GIT_DIFF_RENAME_FROM_PREFIX,
  GIT_DIFF_RENAME_TO_PREFIX,
  GIT_DIFF_SPACE_SEPARATOR,
  GIT_DIFF_SRC_PREFIX,
  GIT_DIFF_TAB_CHAR,
  HEX_RADIX,
  MIN_QUOTED_TOKEN_LENGTH,
  NEWLINE_CHAR,
  OCTAL_RADIX,
  ONE,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { toPosixRelativePath } from "../security/pathGuard.js";

export interface CanonicalPathPair {
  readonly src: string;
  readonly dst: string;
}

function unescapeGitQuotedToken(token: string): string {
  if (
    token.length < MIN_QUOTED_TOKEN_LENGTH ||
    !token.startsWith(GIT_DIFF_QUOTE_CHAR) ||
    !token.endsWith(GIT_DIFF_QUOTE_CHAR)
  ) {
    return token;
  }

  const inner = token.slice(ONE, token.length - ONE);
  const bytes: number[] = [];
  for (let index = ZERO; index < inner.length; index += ONE) {
    const ch = inner[index];
    if (ch !== GIT_DIFF_ESCAPE_CHAR) {
      if (ch !== undefined) {
        const chunk = Buffer.from(ch, UTF8_ENCODING);
        for (const byte of chunk) {
          bytes.push(byte);
        }
      }
      continue;
    }

    const next = inner[index + ONE];
    if (next === undefined) {
      break;
    }
    if (next >= "0" && next <= "7") {
      const octalSlice = inner.slice(
        index + ONE,
        index + ONE + ESCAPE_OCTAL_SLICE_LENGTH,
      );
      bytes.push(Number.parseInt(octalSlice, OCTAL_RADIX));
      index += octalSlice.length;
      continue;
    }
    if (next === "x") {
      const hexSlice = inner.slice(
        index + ONE + ONE,
        index + ONE + ONE + ESCAPE_HEX_SLICE_LENGTH,
      );
      if (hexSlice.length === ESCAPE_HEX_SLICE_LENGTH) {
        bytes.push(Number.parseInt(hexSlice, HEX_RADIX));
        index += ONE + ESCAPE_HEX_SLICE_LENGTH;
        continue;
      }
    }
    if (next === "u" || next === "U") {
      const len =
        next === "u"
          ? ESCAPE_UNICODE4_SLICE_LENGTH
          : ESCAPE_UNICODE8_SLICE_LENGTH;
      const codeSlice = inner.slice(index + ONE + ONE, index + ONE + ONE + len);
      const codePoint = Number.parseInt(codeSlice, HEX_RADIX);
      if (!Number.isNaN(codePoint)) {
        const chunk = Buffer.from(
          String.fromCodePoint(codePoint),
          UTF8_ENCODING,
        );
        for (const byte of chunk) {
          bytes.push(byte);
        }
        index += ONE + len;
        continue;
      }
    }

    const mapped =
      next === "n"
        ? NEWLINE_CHAR
        : next === "r"
          ? CARRIAGE_RETURN_CHAR
          : next === "t"
            ? GIT_DIFF_TAB_CHAR
            : next;
    const chunk = Buffer.from(mapped, UTF8_ENCODING);
    for (const byte of chunk) {
      bytes.push(byte);
    }
    index += ONE;
  }

  return Buffer.from(bytes).toString(UTF8_ENCODING);
}

function stripTrailingTab(value: string): string {
  if (value.endsWith(GIT_DIFF_TAB_CHAR)) {
    return value.slice(ZERO, value.length - ONE);
  }
  return value;
}

function stripExpectedGitPrefix(
  rawToken: string,
  expectedPrefix: string,
): string | null {
  const unquoted = unescapeGitQuotedToken(stripTrailingTab(rawToken.trim()));
  if (!unquoted.startsWith(expectedPrefix)) {
    return null;
  }
  const normalized = toPosixRelativePath(unquoted.slice(expectedPrefix.length));
  return normalized.length > ZERO ? normalized : null;
}

function parseRawHeaderPath(rawToken: string): string | null {
  const unquoted = unescapeGitQuotedToken(stripTrailingTab(rawToken.trim()));
  const normalized = toPosixRelativePath(unquoted);
  return normalized.length > ZERO ? normalized : null;
}

function findClosingQuoteIndex(text: string): number {
  let escaped = false;
  for (let index = ONE; index < text.length; index += ONE) {
    const ch = text[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === GIT_DIFF_ESCAPE_CHAR) {
      escaped = true;
      continue;
    }
    if (ch === GIT_DIFF_QUOTE_CHAR) {
      return index;
    }
  }
  return -ONE;
}

export function parseCanonicalDiffHeaderPair(
  headerLine: string,
  allowedPairs: readonly CanonicalPathPair[],
): CanonicalPathPair | null {
  if (!headerLine.startsWith(DIFF_GIT_HEADER_PREFIX)) {
    return null;
  }
  const body = headerLine.slice(DIFF_GIT_HEADER_PREFIX.length);

  for (const pair of allowedPairs) {
    if (
      body ===
      `${GIT_DIFF_SRC_PREFIX}${pair.src}${GIT_DIFF_SPACE_SEPARATOR}${GIT_DIFF_DST_PREFIX}${pair.dst}`
    ) {
      return pair;
    }
  }

  let rawSrcToken: string;
  let rawDstToken: string;

  if (body.startsWith(GIT_DIFF_QUOTE_CHAR)) {
    const closeQuote = findClosingQuoteIndex(body);
    if (
      closeQuote === -ONE ||
      body[closeQuote + ONE] !== GIT_DIFF_SPACE_SEPARATOR
    ) {
      return null;
    }
    rawSrcToken = body.slice(ZERO, closeQuote + ONE);
    rawDstToken = body.slice(closeQuote + ONE + ONE);
  } else {
    const separator = `${GIT_DIFF_SPACE_SEPARATOR}${GIT_DIFF_DST_PREFIX}`;
    const separatorIndex = body.indexOf(separator);
    if (separatorIndex === -ONE) {
      return null;
    }
    rawSrcToken = body.slice(ZERO, separatorIndex);
    rawDstToken = body.slice(separatorIndex + ONE);
  }

  const parsedSrc = stripExpectedGitPrefix(rawSrcToken, GIT_DIFF_SRC_PREFIX);
  const parsedDst = stripExpectedGitPrefix(rawDstToken, GIT_DIFF_DST_PREFIX);
  if (parsedSrc === null || parsedDst === null) {
    return null;
  }

  for (const pair of allowedPairs) {
    if (pair.src === parsedSrc && pair.dst === parsedDst) {
      return pair;
    }
  }
  return null;
}

export function isBinaryDiffSection(section: string): boolean {
  const lines = section.split(NEWLINE_CHAR);
  for (const line of lines) {
    if (line.startsWith(GIT_DIFF_HUNK_HEADER_PREFIX)) {
      break;
    }
    if (
      line === GIT_DIFF_BINARY_PATCH_LINE ||
      line.startsWith(GIT_DIFF_BINARY_FILES_PREFIX)
    ) {
      return true;
    }
  }
  return false;
}

export function verifySectionMetadataMatchesPair(
  section: string,
  pair: CanonicalPathPair,
): boolean {
  const lines = section.split(NEWLINE_CHAR);
  for (let index = ONE; index < lines.length; index += ONE) {
    const line = lines[index];
    if (line === undefined) {
      continue;
    }
    if (line.startsWith(GIT_DIFF_HUNK_HEADER_PREFIX)) {
      break;
    }

    if (line.startsWith(GIT_DIFF_OLD_FILE_PREFIX)) {
      const target = line.slice(GIT_DIFF_OLD_FILE_PREFIX.length);
      if (target.trim() === GIT_DIFF_DEV_NULL_PATH) {
        continue;
      }
      if (stripExpectedGitPrefix(target, GIT_DIFF_SRC_PREFIX) !== pair.src) {
        return false;
      }
      continue;
    }

    if (line.startsWith(GIT_DIFF_NEW_FILE_PREFIX)) {
      const target = line.slice(GIT_DIFF_NEW_FILE_PREFIX.length);
      if (target.trim() === GIT_DIFF_DEV_NULL_PATH) {
        continue;
      }
      if (stripExpectedGitPrefix(target, GIT_DIFF_DST_PREFIX) !== pair.dst) {
        return false;
      }
      continue;
    }

    if (line.startsWith(GIT_DIFF_RENAME_FROM_PREFIX)) {
      const target = line.slice(GIT_DIFF_RENAME_FROM_PREFIX.length);
      if (parseRawHeaderPath(target) !== pair.src) {
        return false;
      }
      continue;
    }

    if (line.startsWith(GIT_DIFF_RENAME_TO_PREFIX)) {
      const target = line.slice(GIT_DIFF_RENAME_TO_PREFIX.length);
      if (parseRawHeaderPath(target) !== pair.dst) {
        return false;
      }
      continue;
    }

    if (line.startsWith(GIT_DIFF_COPY_FROM_PREFIX)) {
      const target = line.slice(GIT_DIFF_COPY_FROM_PREFIX.length);
      if (parseRawHeaderPath(target) !== pair.src) {
        return false;
      }
      continue;
    }

    if (line.startsWith(GIT_DIFF_COPY_TO_PREFIX)) {
      const target = line.slice(GIT_DIFF_COPY_TO_PREFIX.length);
      if (parseRawHeaderPath(target) !== pair.dst) {
        return false;
      }
    }
  }

  return true;
}

export function splitDiffSections(rawDiff: string): string[] {
  if (rawDiff === "") {
    return [];
  }
  const normalized = rawDiff.replaceAll(
    `${CARRIAGE_RETURN_CHAR}${NEWLINE_CHAR}`,
    NEWLINE_CHAR,
  );
  const lines = normalized.split(NEWLINE_CHAR);
  const sections: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (line.startsWith(DIFF_GIT_HEADER_PREFIX) && current.length > ZERO) {
      sections.push(current.join(NEWLINE_CHAR));
      current = [line];
    } else {
      current.push(line);
    }
  }

  if (current.length > ZERO) {
    sections.push(current.join(NEWLINE_CHAR));
  }
  return sections;
}
