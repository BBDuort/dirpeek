import {
  ALLOWED_TOOL_NAMES,
  MAX_OUTLINE_FILES,
  MAX_READ_BATCH_ITEMS,
  MAX_RESPONSE_BYTE_BUDGET,
  MAX_SEARCH_CONTEXT_LINES,
  MAX_SEARCH_HITS,
  MAX_SEARCH_PATTERN_LENGTH,
  MAX_TREE_DEPTH,
  MAX_TREE_ENTRIES,
  normalizeWorkspaceLookupKey,
  TOOL_ARG_WORKSPACE,
  TOOL_GIT_DIFF,
  TOOL_OUTLINE,
  TOOL_READ_LINES,
  TOOL_SEARCH,
  TOOL_TREE,
  validateWorkspaceName,
  type GitDiffToolInput,
  type OutlineToolInput,
  type ReadLinesItemInput,
  type ReadLinesToolInput,
  type SearchMode,
  type SearchToolInput,
  type ToolName,
  type TreeToolInput,
} from "@dirpeek/shared";
import {
  FIRST_LINE_NUMBER,
  MIN_GIT_DIFF_BYTES,
  MIN_OUTLINE_FILES,
  MIN_READ_BATCH_ITEMS,
  MIN_SEARCH_CONTEXT_LINES,
  MIN_SEARCH_HITS,
  MIN_TREE_DEPTH,
  MIN_TREE_ENTRIES,
  ONE,
  ZERO,
} from "../constants.js";
import { InvalidParamsError, ToolExecutionError } from "../errors.js";
import { validateGitDiffRefs } from "../tools/gitRunner.js";
import { validateGlobPattern } from "../tools/glob.js";
import { validateSymbolSelector } from "../tools/readSymbols.js";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertAllowedKeys(
  record: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
  context: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) {
      throw new InvalidParamsError(`Unknown parameter "${key}" in ${context}`);
    }
  }
}

export function validateWorkspacesInput(rawArgs: unknown): void {
  if (rawArgs !== undefined && (!isPlainRecord(rawArgs) || Object.keys(rawArgs).length !== ZERO)) {
    throw new InvalidParamsError("Invalid params");
  }
}

function fileToolArguments(
  args: unknown,
  tool: ToolName,
  workspaceName?: string,
): Record<string, unknown> {
  if (!isPlainRecord(args)) {
    throw new InvalidParamsError(`${tool} arguments must be an object`);
  }
  if (!Object.hasOwn(args, TOOL_ARG_WORKSPACE)) {
    return args;
  }
  const { [TOOL_ARG_WORKSPACE]: name, ...input } = args;
  if (!validateWorkspaceName(name)) {
    throw new InvalidParamsError("Invalid params");
  }
  if (
    workspaceName !== undefined &&
    normalizeWorkspaceLookupKey(name) !== normalizeWorkspaceLookupKey(workspaceName)
  ) {
    throw new ToolExecutionError(
      `Workspace "${name}" is not latched. Active workspaces: ${workspaceName}.`,
    );
  }
  return input;
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
  context: string,
): string | undefined {
  const value = record[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new InvalidParamsError(`"${key}" in ${context} must be a string`);
  }
  return value;
}

function readRequiredNonEmptyString(
  record: Record<string, unknown>,
  key: string,
  context: string,
): string {
  const value = record[key];
  if (typeof value !== "string" || value.length < ONE) {
    throw new InvalidParamsError(`"${key}" in ${context} must be a non-empty string`);
  }
  return value;
}

function readOptionalBoolean(
  record: Record<string, unknown>,
  key: string,
  context: string,
): boolean | undefined {
  const value = record[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw new InvalidParamsError(`"${key}" in ${context} must be a boolean`);
  }
  return value;
}

function readOptionalBoundedInteger(
  record: Record<string, unknown>,
  key: string,
  min: number,
  max: number | undefined,
  context: string,
): number | undefined {
  const value = record[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new InvalidParamsError(`"${key}" in ${context} must be an integer`);
  }
  if (value < min) {
    throw new InvalidParamsError(`"${key}" in ${context} must be >= ${min}`);
  }
  if (max !== undefined && value > max) {
    throw new InvalidParamsError(`"${key}" in ${context} must be <= ${max}`);
  }
  return value;
}

const TREE_KEYS = new Set([
  "subpath",
  "glob",
  "depth",
  "maxEntries",
  "includeStats",
  "includeGit",
]);
const SEARCH_KEYS = new Set([
  "pattern",
  "mode",
  "ignoreCase",
  "subpath",
  "glob",
  "filesOnly",
  "contextLines",
  "maxHits",
]);
const READ_LINES_KEYS = new Set(["items", "lineNumbers"]);
const READ_LINES_ITEM_KEYS = new Set(["path", "startLine", "endLine", "symbol"]);
const GIT_DIFF_KEYS = new Set([
  "staged",
  "baseRef",
  "commit",
  "statOnly",
  "includeUntracked",
  "paths",
  "maxBytes",
]);
const OUTLINE_KEYS = new Set(["subpath", "glob", "maxFiles", "includeImports"]);
const ALLOWED_TOOL_NAME_SET: ReadonlySet<string> = new Set(ALLOWED_TOOL_NAMES);

export function assertValidToolName(name: unknown): ToolName {
  if (typeof name !== "string" || !ALLOWED_TOOL_NAME_SET.has(name)) {
    throw new InvalidParamsError(`Unknown or disallowed tool: ${String(name)}`);
  }
  return name as ToolName;
}

export function validateTreeInput(args: unknown, workspaceName?: string): TreeToolInput {
  if (args === undefined) {
    return {};
  }
  const rawArgs = fileToolArguments(args, TOOL_TREE, workspaceName);
  assertAllowedKeys(rawArgs, TREE_KEYS, TOOL_TREE);
  const subpath = readOptionalString(rawArgs, "subpath", TOOL_TREE);
  const glob = readOptionalString(rawArgs, "glob", TOOL_TREE);
  if (glob !== undefined) {
    validateGlobPattern(glob);
  }
  const depth = readOptionalBoundedInteger(
    rawArgs,
    "depth",
    MIN_TREE_DEPTH,
    MAX_TREE_DEPTH,
    TOOL_TREE,
  );
  const maxEntries = readOptionalBoundedInteger(
    rawArgs,
    "maxEntries",
    MIN_TREE_ENTRIES,
    MAX_TREE_ENTRIES,
    TOOL_TREE,
  );
  const includeStats = readOptionalBoolean(rawArgs, "includeStats", TOOL_TREE);
  const includeGit = readOptionalBoolean(rawArgs, "includeGit", TOOL_TREE);
  return {
    ...(subpath !== undefined ? { subpath } : {}),
    ...(glob !== undefined ? { glob } : {}),
    ...(depth !== undefined ? { depth } : {}),
    ...(maxEntries !== undefined ? { maxEntries } : {}),
    ...(includeStats !== undefined ? { includeStats } : {}),
    ...(includeGit !== undefined ? { includeGit } : {}),
  };
}

export function validateSearchInput(args: unknown, workspaceName?: string): SearchToolInput {
  const rawArgs = fileToolArguments(args, TOOL_SEARCH, workspaceName);
  assertAllowedKeys(rawArgs, SEARCH_KEYS, TOOL_SEARCH);
  const pattern = readRequiredNonEmptyString(rawArgs, "pattern", TOOL_SEARCH);
  if (pattern.length > MAX_SEARCH_PATTERN_LENGTH) {
    throw new InvalidParamsError(
      `"pattern" in ${TOOL_SEARCH} exceeds maximum length of ${MAX_SEARCH_PATTERN_LENGTH} characters`,
    );
  }

  let mode: SearchMode | undefined;
  if (rawArgs["mode"] !== undefined) {
    if (rawArgs["mode"] !== "literal" && rawArgs["mode"] !== "regex") {
      throw new InvalidParamsError(`"mode" in ${TOOL_SEARCH} must be "literal" or "regex"`);
    }
    mode = rawArgs["mode"];
  }

  const ignoreCase = readOptionalBoolean(rawArgs, "ignoreCase", TOOL_SEARCH);
  const subpath = readOptionalString(rawArgs, "subpath", TOOL_SEARCH);
  const glob = readOptionalString(rawArgs, "glob", TOOL_SEARCH);
  if (glob !== undefined) {
    validateGlobPattern(glob);
  }
  const filesOnly = readOptionalBoolean(rawArgs, "filesOnly", TOOL_SEARCH);
  const contextLines = readOptionalBoundedInteger(
    rawArgs,
    "contextLines",
    MIN_SEARCH_CONTEXT_LINES,
    MAX_SEARCH_CONTEXT_LINES,
    TOOL_SEARCH,
  );
  const maxHits = readOptionalBoundedInteger(
    rawArgs,
    "maxHits",
    MIN_SEARCH_HITS,
    MAX_SEARCH_HITS,
    TOOL_SEARCH,
  );

  return {
    pattern,
    ...(mode !== undefined ? { mode } : {}),
    ...(ignoreCase !== undefined ? { ignoreCase } : {}),
    ...(subpath !== undefined ? { subpath } : {}),
    ...(glob !== undefined ? { glob } : {}),
    ...(filesOnly !== undefined ? { filesOnly } : {}),
    ...(contextLines !== undefined ? { contextLines } : {}),
    ...(maxHits !== undefined ? { maxHits } : {}),
  };
}

export function validateReadLinesInput(args: unknown, workspaceName?: string): ReadLinesToolInput {
  const rawArgs = fileToolArguments(args, TOOL_READ_LINES, workspaceName);
  assertAllowedKeys(rawArgs, READ_LINES_KEYS, TOOL_READ_LINES);
  const lineNumbers = readOptionalBoolean(rawArgs, "lineNumbers", TOOL_READ_LINES);
  const rawItems = rawArgs["items"];
  if (!Array.isArray(rawItems)) {
    throw new InvalidParamsError(`"items" in ${TOOL_READ_LINES} must be an array`);
  }
  if (rawItems.length < MIN_READ_BATCH_ITEMS || rawItems.length > MAX_READ_BATCH_ITEMS) {
    throw new InvalidParamsError(
      `"items" in ${TOOL_READ_LINES} must have between ${MIN_READ_BATCH_ITEMS} and ${MAX_READ_BATCH_ITEMS} items`,
    );
  }

  const validatedItems: ReadLinesItemInput[] = rawItems.map((rawItem, index) => {
    const context = `${TOOL_READ_LINES}.items[${index}]`;
    if (!isPlainRecord(rawItem)) {
      throw new InvalidParamsError(`${context} must be an object`);
    }
    assertAllowedKeys(rawItem, READ_LINES_ITEM_KEYS, context);
    const filePath = readRequiredNonEmptyString(rawItem, "path", context);
    const symbol = readOptionalString(rawItem, "symbol", context);
    const startLine = readOptionalBoundedInteger(
      rawItem,
      "startLine",
      FIRST_LINE_NUMBER,
      undefined,
      context,
    );
    const endLine = readOptionalBoundedInteger(
      rawItem,
      "endLine",
      FIRST_LINE_NUMBER,
      undefined,
      context,
    );
    const effectiveStart = startLine ?? FIRST_LINE_NUMBER;
    if (endLine !== undefined && endLine < effectiveStart) {
      throw new InvalidParamsError(
        `"endLine" (${endLine}) in ${context} must be >= "startLine" (${effectiveStart})`,
      );
    }
    const item = {
      path: filePath,
      ...(symbol !== undefined ? { symbol } : {}),
      ...(startLine !== undefined ? { startLine } : {}),
      ...(endLine !== undefined ? { endLine } : {}),
    };
    validateSymbolSelector(item);
    return item;
  });

  return { items: validatedItems, ...(lineNumbers !== undefined ? { lineNumbers } : {}) };
}

export function validateGitDiffInput(args: unknown, workspaceName?: string): GitDiffToolInput {
  if (args === undefined) {
    return {};
  }
  const rawArgs = fileToolArguments(args, TOOL_GIT_DIFF, workspaceName);
  assertAllowedKeys(rawArgs, GIT_DIFF_KEYS, TOOL_GIT_DIFF);

  const staged = readOptionalBoolean(rawArgs, "staged", TOOL_GIT_DIFF);
  const baseRef = readOptionalString(rawArgs, "baseRef", TOOL_GIT_DIFF);
  const commit = readOptionalString(rawArgs, "commit", TOOL_GIT_DIFF);
  const statOnly = readOptionalBoolean(rawArgs, "statOnly", TOOL_GIT_DIFF);
  const includeUntracked = readOptionalBoolean(rawArgs, "includeUntracked", TOOL_GIT_DIFF);

  validateGitDiffRefs({ staged, baseRef, commit, includeUntracked });

  let paths: string[] | undefined;
  if (rawArgs["paths"] !== undefined) {
    const rawPaths = rawArgs["paths"];
    if (!Array.isArray(rawPaths)) {
      throw new InvalidParamsError(`"paths" in ${TOOL_GIT_DIFF} must be an array of strings`);
    }
    paths = rawPaths.map((entry, index) => {
      if (typeof entry !== "string" || entry.length < ONE) {
        throw new InvalidParamsError(
          `"paths[${index}]" in ${TOOL_GIT_DIFF} must be a non-empty string`,
        );
      }
      return entry;
    });
  }

  const maxBytes = readOptionalBoundedInteger(
    rawArgs,
    "maxBytes",
    MIN_GIT_DIFF_BYTES,
    MAX_RESPONSE_BYTE_BUDGET,
    TOOL_GIT_DIFF,
  );

  return {
    ...(staged !== undefined ? { staged } : {}),
    ...(baseRef !== undefined ? { baseRef } : {}),
    ...(commit !== undefined ? { commit } : {}),
    ...(statOnly !== undefined ? { statOnly } : {}),
    ...(includeUntracked !== undefined ? { includeUntracked } : {}),
    ...(paths !== undefined ? { paths } : {}),
    ...(maxBytes !== undefined ? { maxBytes } : {}),
  };
}

export function validateOutlineInput(args: unknown, workspaceName?: string): OutlineToolInput {
  if (args === undefined) {
    return {};
  }
  const rawArgs = fileToolArguments(args, TOOL_OUTLINE, workspaceName);
  assertAllowedKeys(rawArgs, OUTLINE_KEYS, TOOL_OUTLINE);

  const subpath = readOptionalString(rawArgs, "subpath", TOOL_OUTLINE);
  const includeImports = readOptionalBoolean(rawArgs, "includeImports", TOOL_OUTLINE);
  const glob = readOptionalString(rawArgs, "glob", TOOL_OUTLINE);
  if (glob !== undefined) {
    validateGlobPattern(glob);
  }
  const maxFiles = readOptionalBoundedInteger(
    rawArgs,
    "maxFiles",
    MIN_OUTLINE_FILES,
    MAX_OUTLINE_FILES,
    TOOL_OUTLINE,
  );

  return {
    ...(subpath !== undefined ? { subpath } : {}),
    ...(glob !== undefined ? { glob } : {}),
    ...(maxFiles !== undefined ? { maxFiles } : {}),
    ...(includeImports !== undefined ? { includeImports } : {}),
  };
}
