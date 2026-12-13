import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  GIT_DIFF_TIMEOUT_MS,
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
  GIT_COMMAND,
  GIT_DIFF_MAX_BUFFER_BYTES,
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
import { ToolExecutionError } from "../errors.js";
import { hasBinaryExtension } from "../security/binaryGuard.js";
import { toPosixRelativePath } from "../security/pathGuard.js";
import { isSecretDeniedPath } from "../security/secretDenylist.js";
import { type WorkspaceFence } from "../security/workspaceFence.js";

const execFileAsync = promisify(execFile);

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
    !token.startsWith('"') ||
    !token.endsWith('"')
  ) {
    return token;
  }

  const inner = token.slice(ONE, token.length - ONE);
  const bytes: number[] = [];
  for (let index = ZERO; index < inner.length; index += ONE) {
    const ch = inner[index];
    if (ch !== "\\") {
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
      const octalSlice = inner.slice(index + ONE, index + ONE + ESCAPE_OCTAL_SLICE_LENGTH);
      bytes.push(Number.parseInt(octalSlice, OCTAL_RADIX));
      index += octalSlice.length;
      continue;
    }
    if (next === "x") {
      const hexSlice = inner.slice(index + ONE + ONE, index + ONE + ONE + ESCAPE_HEX_SLICE_LENGTH);
      if (hexSlice.length === ESCAPE_HEX_SLICE_LENGTH) {
        bytes.push(Number.parseInt(hexSlice, HEX_RADIX));
        index += ONE + ESCAPE_HEX_SLICE_LENGTH;
        continue;
      }
    }
    if (next === "u" || next === "U") {
      const len = next === "u" ? ESCAPE_UNICODE4_SLICE_LENGTH : ESCAPE_UNICODE8_SLICE_LENGTH;
      const codeSlice = inner.slice(index + ONE + ONE, index + ONE + ONE + len);
      const codePoint = Number.parseInt(codeSlice, HEX_RADIX);
      if (!Number.isNaN(codePoint)) {
        const chunk = Buffer.from(String.fromCodePoint(codePoint), UTF8_ENCODING);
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
            ? "\t"
            : next;
    const chunk = Buffer.from(mapped, UTF8_ENCODING);
    for (const byte of chunk) {
      bytes.push(byte);
    }
    index += ONE;
  }

  return Buffer.from(bytes).toString(UTF8_ENCODING);
}

function stripGitDiffPrefix(rawPath: string): string {
  const unquoted = unescapeGitQuotedToken(rawPath.trim());
  if (unquoted.startsWith("a/") || unquoted.startsWith("b/")) {
    return toPosixRelativePath(unquoted.slice(ONE + ONE));
  }
  return toPosixRelativePath(unquoted);
}

function parseDiffHeaderPaths(headerLine: string): readonly string[] {
  const body = headerLine.slice(DIFF_GIT_HEADER_PREFIX.length);
  const paths: string[] = [];

  if (body.startsWith('"')) {
    const firstClose = body.indexOf('" ', ONE);
    if (firstClose !== -ONE) {
      paths.push(stripGitDiffPrefix(body.slice(ZERO, firstClose + ONE)));
      paths.push(stripGitDiffPrefix(body.slice(firstClose + ONE + ONE)));
      return paths;
    }
  }

  const separatorIndex = body.indexOf(" b/");
  if (separatorIndex !== -ONE) {
    paths.push(stripGitDiffPrefix(body.slice(ZERO, separatorIndex)));
    paths.push(stripGitDiffPrefix(body.slice(separatorIndex + ONE)));
    return paths;
  }

  const parts = body.split(" ");
  for (const part of parts) {
    if (part !== "") {
      paths.push(stripGitDiffPrefix(part));
    }
  }
  return paths;
}

function extractSectionPaths(section: string): readonly string[] {
  const lines = section.split(NEWLINE_CHAR);
  const firstLine = lines[ZERO];
  const candidatePaths = new Set<string>();

  if (firstLine !== undefined && firstLine.startsWith(DIFF_GIT_HEADER_PREFIX)) {
    for (const parsed of parseDiffHeaderPaths(firstLine)) {
      if (parsed !== "") {
        candidatePaths.add(parsed);
      }
    }
  }

  for (const line of lines) {
    if (line.startsWith("--- ") && !line.startsWith("--- /dev/null")) {
      candidatePaths.add(stripGitDiffPrefix(line.slice("--- ".length)));
    } else if (line.startsWith("+++ ") && !line.startsWith("+++ /dev/null")) {
      candidatePaths.add(stripGitDiffPrefix(line.slice("+++ ".length)));
    } else if (line.startsWith("rename from ")) {
      candidatePaths.add(stripGitDiffPrefix(line.slice("rename from ".length)));
    } else if (line.startsWith("rename to ")) {
      candidatePaths.add(stripGitDiffPrefix(line.slice("rename to ".length)));
    }
  }

  return [...candidatePaths];
}

function isBinaryDiffSection(section: string): boolean {
  const lines = section.split(NEWLINE_CHAR);
  for (const line of lines) {
    if (line === "GIT binary patch" || line.startsWith("Binary files ")) {
      return true;
    }
  }
  return false;
}

function splitDiffSections(rawDiff: string): string[] {
  if (rawDiff === "") {
    return [];
  }
  const normalized = rawDiff.replaceAll(`${CARRIAGE_RETURN_CHAR}${NEWLINE_CHAR}`, NEWLINE_CHAR);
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

function truncateDiffAtLineBoundary(diffText: string, maxBytes: number): {
  text: string;
  truncated: boolean;
} {
  const totalBytes = Buffer.byteLength(diffText, UTF8_ENCODING);
  if (totalBytes <= maxBytes) {
    return { text: diffText, truncated: false };
  }

  const lines = diffText.split(NEWLINE_CHAR);
  const kept: string[] = [];
  let usedBytes = ZERO;

  for (const line of lines) {
    const piece = kept.length === ZERO ? line : `${NEWLINE_CHAR}${line}`;
    const pieceBytes = Buffer.byteLength(piece, UTF8_ENCODING);
    if (usedBytes + pieceBytes > maxBytes) {
      break;
    }
    kept.push(line);
    usedBytes += pieceBytes;
  }

  return {
    text: kept.join(NEWLINE_CHAR),
    truncated: true,
  };
}

async function runGitCommand(cwd: string, args: readonly string[]): Promise<string> {
  const result = await execFileAsync(GIT_COMMAND, [...args], {
    cwd,
    timeout: GIT_DIFF_TIMEOUT_MS,
    maxBuffer: GIT_DIFF_MAX_BUFFER_BYTES,
    encoding: UTF8_ENCODING,
    windowsHide: true,
  });
  return result.stdout;
}

async function isInsideGitWorkTree(cwd: string): Promise<boolean> {
  try {
    const output = await runGitCommand(cwd, ["rev-parse", "--is-inside-work-tree"]);
    return output.trim() === "true";
  } catch {
    return false;
  }
}

export async function executeGitDiffTool(
  fence: WorkspaceFence,
  input: GitDiffToolInput = {},
): Promise<GitDiffToolOutput> {
  const staged = input.staged ?? false;
  const maxBytes = clampMaxBytes(input.maxBytes);

  const validatedPaths: string[] = [];
  if (input.paths !== undefined) {
    for (const requestedPath of input.paths) {
      const resolved = await fence.resolveAllowedPath(requestedPath);
      validatedPaths.push(
        resolved.relativePath === "" ? ROOT_RELATIVE_PATH : resolved.relativePath,
      );
    }
  }

  if (!(await isInsideGitWorkTree(fence.canonicalRoot))) {
    return {
      isGitRepository: false,
      staged,
      diff: "",
      truncated: false,
      byteLength: ZERO,
      excludedFiles: ZERO,
      message: "Workspace is not a Git repository.",
    };
  }

  const gitArgs: string[] = [
    "diff",
    "--relative",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
  ];
  if (staged) {
    gitArgs.push("--cached");
  }
  gitArgs.push("--");
  if (validatedPaths.length > ZERO) {
    gitArgs.push(...validatedPaths);
  } else {
    gitArgs.push(ROOT_RELATIVE_PATH);
  }

  let rawDiff: string;
  try {
    rawDiff = await runGitCommand(fence.canonicalRoot, gitArgs);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolExecutionError(`git diff failed: ${message}`);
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
    const sectionPaths = extractSectionPaths(section);
    let sectionAllowed = sectionPaths.length > ZERO;
    for (const sectionPath of sectionPaths) {
      if (
        isSecretDeniedPath(sectionPath) ||
        hasBinaryExtension(sectionPath) ||
        !(await fence.isPathAllowed(sectionPath, false))
      ) {
        sectionAllowed = false;
        break;
      }
    }
    if (!sectionAllowed) {
      excludedFiles += ONE;
      continue;
    }
    allowedSections.push(section);
  }

  const combinedDiff = allowedSections.join(NEWLINE_CHAR);
  const { text: boundedDiff, truncated } = truncateDiffAtLineBoundary(combinedDiff, maxBytes);

  return {
    isGitRepository: true,
    staged,
    diff: boundedDiff,
    truncated,
    byteLength: Buffer.byteLength(boundedDiff, UTF8_ENCODING),
    excludedFiles,
  };
}
