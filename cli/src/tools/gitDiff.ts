import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  MAX_RESPONSE_BYTE_BUDGET,
  type GitDiffToolInput,
  type GitDiffToolOutput,
} from "@dirpeek/shared";
import {
  CARRIAGE_RETURN_CHAR,
  DIFF_GIT_HEADER_PREFIX,
  ESCAPE_HEX_SLICE_LENGTH,
  ESCAPE_OCTAL_SLICE_LENGTH,
  ESCAPE_UNICODE4_SLICE_LENGTH,
  ESCAPE_UNICODE8_SLICE_LENGTH,
  GIT_CONFIG_DISABLE_MNEMONIC_PREFIX,
  GIT_CONFIG_DISABLE_NO_PREFIX,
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
  GIT_FLAG_CONFIG,
  GIT_FLAG_DST_PREFIX_B,
  GIT_FLAG_LITERAL_PATHSPECS,
  GIT_FLAG_SRC_PREFIX_A,
  HEX_RADIX,
  MIN_GIT_DIFF_BYTES,
  MIN_QUOTED_TOKEN_LENGTH,
  NEWLINE_CHAR,
  OCTAL_RADIX,
  ONE,
  ROOT_RELATIVE_PATH,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import {
  InvalidParamsError,
  SecurityFenceError,
  ToolExecutionError,
} from "../errors.js";
import { hasBinaryExtension } from "../security/binaryGuard.js";
import { toPosixRelativePath } from "../security/pathGuard.js";
import { isSecretDeniedPath } from "../security/secretDenylist.js";
import { type WorkspaceFence } from "../security/workspaceFence.js";
import {
  collectFencedDiffStat,
  collectFencedNumstatEntries,
  collectFencedUntrackedFiles,
  resolveFencedGitPath,
  truncateTextAtLineBoundary,
} from "./gitFence.js";
import {
  assertGitCommitRefExists,
  isInsideGitWorkTree,
  runGitCommand,
  validateGitBaseRefSyntax,
} from "./gitRunner.js";

interface CanonicalPathPair {
  readonly src: string;
  readonly dst: string;
}

function clampMaxBytes(maxBytes: number | undefined): number {
  if (maxBytes === undefined) {
    return DEFAULT_RESPONSE_BYTE_BUDGET;
  }
  const floored = Math.floor(maxBytes);
  return Math.min(MAX_RESPONSE_BYTE_BUDGET, Math.max(MIN_GIT_DIFF_BYTES, floored));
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

function parseCanonicalDiffHeaderPair(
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

function isBinaryDiffSection(section: string): boolean {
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

function verifySectionMetadataMatchesPair(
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

function splitDiffSections(rawDiff: string): string[] {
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

async function runUnifiedDiff(
  fence: WorkspaceFence,
  staged: boolean,
  baseRef: string | undefined,
  effectivePaths: readonly string[],
  maxBytes: number,
): Promise<{
  readonly diff: string;
  readonly truncated: boolean;
  readonly excludedFiles: number;
}> {
  const gitArgs: string[] = [
    GIT_FLAG_LITERAL_PATHSPECS,
    GIT_FLAG_CONFIG,
    GIT_CONFIG_DISABLE_MNEMONIC_PREFIX,
    GIT_FLAG_CONFIG,
    GIT_CONFIG_DISABLE_NO_PREFIX,
    "diff",
    GIT_FLAG_SRC_PREFIX_A,
    GIT_FLAG_DST_PREFIX_B,
    "--relative",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
  ];
  if (staged) {
    gitArgs.push("--cached");
  } else if (baseRef !== undefined) {
    gitArgs.push(baseRef);
  }
  gitArgs.push("--", ...effectivePaths);

  let rawDiff: string;
  let numstatEntries;
  try {
    [rawDiff, numstatEntries] = await Promise.all([
      runGitCommand(fence.canonicalRoot, gitArgs),
      collectFencedNumstatEntries(fence, {
        staged,
        ...(baseRef !== undefined ? { baseRef } : {}),
        paths: effectivePaths,
      }),
    ]);
  } catch (error) {
    if (error instanceof ToolExecutionError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolExecutionError(`git diff failed: ${message}`);
  }

  const allowedPairs: CanonicalPathPair[] = [];
  for (const entry of numstatEntries) {
    if (
      entry.allowed &&
      entry.allowedSrcPath !== null &&
      entry.allowedDstPath !== null
    ) {
      allowedPairs.push({
        src: entry.allowedSrcPath,
        dst: entry.allowedDstPath,
      });
    }
  }

  const sections = splitDiffSections(rawDiff);
  const allowedSections: string[] = [];
  let excludedFiles = ZERO;

  for (const section of sections) {
    if (section.trim() === "") {
      continue;
    }
    if (isBinaryDiffSection(section)) {
      excludedFiles += ONE;
      continue;
    }
    const firstLine = section.split(NEWLINE_CHAR)[ZERO] ?? "";
    const matchedPair = parseCanonicalDiffHeaderPair(firstLine, allowedPairs);
    if (
      matchedPair === null ||
      !verifySectionMetadataMatchesPair(section, matchedPair)
    ) {
      excludedFiles += ONE;
      continue;
    }

    const srcAllowed = await resolveFencedGitPath(fence, matchedPair.src, {
      rejectBinaryExtension: true,
    });
    const dstAllowed =
      matchedPair.dst === matchedPair.src
        ? srcAllowed
        : await resolveFencedGitPath(fence, matchedPair.dst, {
            rejectBinaryExtension: true,
          });
    if (srcAllowed === null || dstAllowed === null) {
      excludedFiles += ONE;
      continue;
    }

    allowedSections.push(section);
  }

  const combinedDiff = allowedSections.join(NEWLINE_CHAR);
  const { text: boundedDiff, truncated } = truncateTextAtLineBoundary(
    combinedDiff,
    maxBytes,
  );
  return {
    diff: boundedDiff,
    truncated,
    excludedFiles,
  };
}

async function resolveValidatedGitDiffPath(
  fence: WorkspaceFence,
  requestedPath: string,
): Promise<string> {
  try {
    const resolved = await fence.resolveAllowedPath(requestedPath);
    if (
      !resolved.isDirectory &&
      (hasBinaryExtension(resolved.relativePath) ||
        hasBinaryExtension(resolved.canonicalPath))
    ) {
      throw new SecurityFenceError(
        "BINARY_FILE",
        `Binary files are excluded from git_diff: ${resolved.relativePath}`,
        resolved.relativePath,
      );
    }
    return resolved.relativePath === ""
      ? ROOT_RELATIVE_PATH
      : resolved.relativePath;
  } catch (error) {
    if (!(error instanceof SecurityFenceError) || error.code !== "NOT_FOUND") {
      throw error;
    }

    const fencedMissing = await resolveFencedGitPath(fence, requestedPath, {
      rejectBinaryExtension: true,
    });
    if (fencedMissing !== null) {
      return fencedMissing;
    }

    const normalized = toPosixRelativePath(requestedPath);
    if (isSecretDeniedPath(normalized)) {
      throw new SecurityFenceError(
        "SECRET_DENIED",
        `Access denied by secret denylist: ${normalized}`,
        normalized,
      );
    }
    if (hasBinaryExtension(normalized)) {
      throw new SecurityFenceError(
        "BINARY_FILE",
        `Binary files are excluded from git_diff: ${normalized}`,
        normalized,
      );
    }
    if (
      normalized.length > ZERO &&
      !(await fence.isPathAllowed(normalized, false))
    ) {
      throw new SecurityFenceError(
        "IGNORED_PATH",
        `Path is excluded by .gitignore: ${normalized}`,
        normalized,
      );
    }
    throw new SecurityFenceError(
      "SYMLINK_ESCAPE",
      `Requested path is outside workspace root: ${requestedPath}`,
      requestedPath,
    );
  }
}

export async function executeGitDiffTool(
  fence: WorkspaceFence,
  input: GitDiffToolInput = {},
): Promise<GitDiffToolOutput> {
  const staged = input.staged ?? false;
  const baseRef = input.baseRef;
  const statOnly = input.statOnly ?? false;
  const maxBytes = clampMaxBytes(input.maxBytes);

  if (staged && baseRef !== undefined) {
    throw new InvalidParamsError(
      'Cannot combine "staged"=true with "baseRef" in git_diff',
    );
  }
  if (baseRef !== undefined) {
    validateGitBaseRefSyntax(baseRef);
  }

  const validatedPaths: string[] = [];
  if (input.paths !== undefined) {
    for (const requestedPath of input.paths) {
      validatedPaths.push(
        await resolveValidatedGitDiffPath(fence, requestedPath),
      );
    }
  }

  if (!(await isInsideGitWorkTree(fence.canonicalRoot))) {
    return {
      isGitRepository: false,
      staged,
      ...(baseRef !== undefined ? { baseRef } : {}),
      ...(input.statOnly !== undefined ? { statOnly } : {}),
      diff: "",
      truncated: false,
      byteLength: ZERO,
      excludedFiles: ZERO,
      message: "Workspace is not a Git repository.",
    };
  }

  if (baseRef !== undefined) {
    await assertGitCommitRefExists(fence.canonicalRoot, baseRef);
  }

  const effectivePaths =
    validatedPaths.length > ZERO ? validatedPaths : [ROOT_RELATIVE_PATH];

  let boundedDiff: string;
  let truncated: boolean;
  let excludedFiles: number;

  if (statOnly) {
    const statResult = await collectFencedDiffStat(fence, {
      staged,
      ...(baseRef !== undefined ? { baseRef } : {}),
      paths: effectivePaths,
      maxBytes,
    });
    boundedDiff = statResult.diffStat;
    truncated = statResult.truncated;
    excludedFiles = statResult.excludedFiles;
  } else {
    const diffResult = await runUnifiedDiff(
      fence,
      staged,
      baseRef,
      effectivePaths,
      maxBytes,
    );
    boundedDiff = diffResult.diff;
    truncated = diffResult.truncated;
    excludedFiles = diffResult.excludedFiles;
  }

  let untrackedFiles: readonly string[] | undefined;
  if (!staged && baseRef === undefined) {
    const untrackedResult = await collectFencedUntrackedFiles(
      fence,
      effectivePaths,
    );
    untrackedFiles = untrackedResult.untrackedFiles;
    excludedFiles += untrackedResult.excludedFiles;
    truncated = truncated || untrackedResult.truncated;
  }

  return {
    isGitRepository: true,
    staged,
    ...(baseRef !== undefined ? { baseRef } : {}),
    ...(input.statOnly !== undefined ? { statOnly } : {}),
    diff: boundedDiff,
    truncated,
    byteLength: Buffer.byteLength(boundedDiff, UTF8_ENCODING),
    excludedFiles,
    ...(untrackedFiles !== undefined ? { untrackedFiles } : {}),
  };
}
