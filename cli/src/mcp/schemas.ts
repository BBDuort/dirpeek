import {
  ALLOWED_TOOL_NAMES,
  DEFAULT_LINE_NUMBERS,
  DEFAULT_OUTLINE_MAX_FILES,
  DEFAULT_READ_LINES_LIMIT,
  DEFAULT_RESPONSE_BYTE_BUDGET,
  DEFAULT_SEARCH_CONTEXT_LINES,
  DEFAULT_SEARCH_MAX_HITS,
  DEFAULT_TREE_DEPTH,
  DEFAULT_TREE_ENTRIES,
  MAX_GIT_REF_LENGTH,
  MAX_GLOB_PATTERN_LENGTH,
  MAX_LINES_PER_FILE,
  MAX_OUTLINE_FILES,
  MAX_READ_BATCH_ITEMS,
  MAX_RESPONSE_BYTE_BUDGET,
  MAX_SEARCH_CONTEXT_LINES,
  MAX_SEARCH_HITS,
  MAX_SEARCH_PATTERN_LENGTH,
  MAX_SYMBOL_QUERY_LENGTH,
  MAX_TREE_DEPTH,
  MAX_TREE_ENTRIES,
  TOOL_GIT_DIFF,
  TOOL_OUTLINE,
  TOOL_READ_LINES,
  TOOL_SEARCH,
  TOOL_TREE,
  type GitDiffToolInput,
  type McpToolDefinition,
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
} from "../constants.js";
import { InvalidParamsError } from "../errors.js";
import { validateGitDiffRefs } from "../tools/gitRunner.js";
import { validateGlobPattern } from "../tools/glob.js";
import { validateSymbolSelector } from "../tools/readSymbols.js";

export const MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    name: TOOL_TREE,
    description:
      "Return a bounded, security-filtered tree with direct child counts on folded directories.",
    inputSchema: {
      type: "object",
      properties: {
        subpath: {
          type: "string",
          description: "Optional relative POSIX directory path within the workspace.",
        },
        glob: {
          type: "string",
          description: "Optional POSIX glob selecting allowed files and their ancestor directories. Patterns with slashes match workspace-relative paths.",
          minLength: ONE,
          maxLength: MAX_GLOB_PATTERN_LENGTH,
        },
        depth: {
          type: "integer",
          description: "Maximum traversal depth.",
          default: DEFAULT_TREE_DEPTH,
          minimum: MIN_TREE_DEPTH,
          maximum: MAX_TREE_DEPTH,
        },
        maxEntries: {
          type: "integer",
          description: "Maximum number of entries to include.",
          default: DEFAULT_TREE_ENTRIES,
          minimum: MIN_TREE_ENTRIES,
          maximum: MAX_TREE_ENTRIES,
        },
        includeStats: {
          type: "boolean",
          description:
            "When true, annotate file lines with byte size and 1-based line counts for allowed non-binary files.",
          default: false,
        },
        includeGit: {
          type: "boolean",
          description:
            "When true, include a fenced Git summary (branch, head, status entries, diff stat, recent commits, and explicit unavailable/incomplete flags if a Git subcommand fails).",
          default: false,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: TOOL_SEARCH,
    description:
      "Search allowed non-binary text files in literal or regex mode, returning file-grouped merged non-overlapping context hunks (or compact per-file summaries when filesOnly is true) with 1-based line numbers and bounded line previews.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description: "Non-empty literal substring or regular expression to match per line.",
          minLength: ONE,
          maxLength: MAX_SEARCH_PATTERN_LENGTH,
        },
        mode: {
          type: "string",
          description: "Pattern matching mode.",
          enum: ["literal", "regex"],
          default: "literal",
        },
        subpath: {
          type: "string",
          description: "Optional relative file or directory path to scope the search.",
        },
        glob: {
          type: "string",
          description:
            "Optional POSIX glob filter (e.g. \"*.ts\", \"src/**/*.py\", \"*.{ts,tsx}\") restricting which allowed files are scanned.",
          minLength: ONE,
          maxLength: MAX_GLOB_PATTERN_LENGTH,
        },
        filesOnly: {
          type: "boolean",
          description:
            "When true, return compact per-file match summaries (matchCount, firstLineNumber) instead of individual line hits.",
          default: false,
        },
        contextLines: {
          type: "integer",
          description: "Number of lines of context before and after each match.",
          default: DEFAULT_SEARCH_CONTEXT_LINES,
          minimum: MIN_SEARCH_CONTEXT_LINES,
          maximum: MAX_SEARCH_CONTEXT_LINES,
        },
        maxHits: {
          type: "integer",
          description:
            "Maximum number of matching lines to return (or maximum matching file summaries when filesOnly is true).",
          default: DEFAULT_SEARCH_MAX_HITS,
          minimum: MIN_SEARCH_HITS,
          maximum: MAX_SEARCH_HITS,
        },
      },
      required: ["pattern"],
      additionalProperties: false,
    },
  },
  {
    name: TOOL_READ_LINES,
    description:
      "Read 1-based inclusive line ranges or complete outline symbols in one batch. Oversized lines return clipped UTF-8 previews with continuation metadata.",
    inputSchema: {
      type: "object",
      properties: {
        lineNumbers: {
          type: "boolean",
          description: "Prefix each line with its original L<number>: label. Set false for raw text.",
          default: DEFAULT_LINE_NUMBERS,
        },
        items: {
          type: "array",
          description: `Batch of up to ${MAX_READ_BATCH_ITEMS} requests. Ranges default to ${DEFAULT_READ_LINES_LIMIT} lines. Each item is capped at ${MAX_LINES_PER_FILE} lines.`,
          minItems: MIN_READ_BATCH_ITEMS,
          maxItems: MAX_READ_BATCH_ITEMS,
          items: {
            type: "object",
            properties: {
              path: {
                type: "string",
                description: "Relative POSIX file path inside the workspace.",
                minLength: ONE,
              },
              symbol: {
                type: "string",
                description: "Exact name or Parent.name, Parent::name or Parent:name. Omit startLine and endLine.",
                minLength: ONE,
                maxLength: MAX_SYMBOL_QUERY_LENGTH,
              },
              startLine: {
                type: "integer",
                description: "1-based inclusive start line, defaulting to the first line for range reads.",
                minimum: FIRST_LINE_NUMBER,
              },
              endLine: {
                type: "integer",
                description: "1-based inclusive end line.",
                minimum: FIRST_LINE_NUMBER,
              },
            },
            required: ["path"],
            additionalProperties: false,
          },
        },
      },
      required: ["items"],
      additionalProperties: false,
    },
  },
  {
    name: TOOL_GIT_DIFF,
    description:
      "Return a read-only unified diff or stat summary of working-tree, staged, or historical changes, scrubbed of secrets and ignored files.",
    inputSchema: {
      type: "object",
      properties: {
        staged: {
          type: "boolean",
          description: "When true, inspect staged changes instead of working tree changes.",
          default: false,
        },
        baseRef: {
          type: "string",
          description:
            "Compare the working tree to a commit, branch or tag. Omit staged=true and commit.",
          minLength: ONE,
          maxLength: MAX_GIT_REF_LENGTH,
        },
        commit: {
          type: "string",
          description: "Inspect one commit by ref or hash against its first parent, or the empty tree for a root commit. Omit staged=true and baseRef.",
          minLength: ONE,
          maxLength: MAX_GIT_REF_LENGTH,
        },
        statOnly: {
          type: "boolean",
          description:
            "When true, return a fenced diff stat summary instead of unified diff patches.",
          default: false,
        },
        paths: {
          type: "array",
          description:
            "Optional relative workspace paths (matched literally; may target deleted or renamed source paths) to restrict the diff.",
          items: {
            type: "string",
            minLength: ONE,
          },
        },
        maxBytes: {
          type: "integer",
          description: "Maximum UTF-8 bytes of diff output to return.",
          default: DEFAULT_RESPONSE_BYTE_BUDGET,
          minimum: MIN_GIT_DIFF_BYTES,
          maximum: MAX_RESPONSE_BYTE_BUDGET,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: TOOL_OUTLINE,
    description:
      "Return compact outline text grouped by file and language, with 1-based line ranges and signatures without bodies.",
    inputSchema: {
      type: "object",
      properties: {
        subpath: {
          type: "string",
          description: "Optional relative POSIX file or directory path within the workspace.",
        },
        glob: {
          type: "string",
          description:
            "Optional POSIX glob filter (e.g. \"*.ts\", \"src/**/*.rs\", \"*.{c,h}\") restricting which allowed files are outlined.",
          minLength: ONE,
          maxLength: MAX_GLOB_PATTERN_LENGTH,
        },
        maxFiles: {
          type: "integer",
          description: "Maximum number of supported files to include in the outline.",
          default: DEFAULT_OUTLINE_MAX_FILES,
          minimum: MIN_OUTLINE_FILES,
          maximum: MAX_OUTLINE_FILES,
        },
        includeImports: {
          type: "boolean",
          description: "Include a bounded list of distinct import targets for each file.",
          default: false,
        },
      },
      additionalProperties: false,
    },
  },
];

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
  "subpath",
  "glob",
  "filesOnly",
  "contextLines",
  "maxHits",
]);
const READ_LINES_KEYS = new Set(["items", "lineNumbers"]);
const READ_LINES_ITEM_KEYS = new Set(["path", "startLine", "endLine", "symbol"]);
const GIT_DIFF_KEYS = new Set(["staged", "baseRef", "commit", "statOnly", "paths", "maxBytes"]);
const OUTLINE_KEYS = new Set(["subpath", "glob", "maxFiles", "includeImports"]);
const ALLOWED_TOOL_NAME_SET: ReadonlySet<string> = new Set(ALLOWED_TOOL_NAMES);

export function assertValidToolName(name: unknown): ToolName {
  if (typeof name !== "string" || !ALLOWED_TOOL_NAME_SET.has(name)) {
    throw new InvalidParamsError(`Unknown or disallowed tool: ${String(name)}`);
  }
  return name as ToolName;
}

export function validateTreeInput(rawArgs: unknown): TreeToolInput {
  if (rawArgs === undefined) {
    return {};
  }
  if (!isPlainRecord(rawArgs)) {
    throw new InvalidParamsError("tree arguments must be an object");
  }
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

export function validateSearchInput(rawArgs: unknown): SearchToolInput {
  if (!isPlainRecord(rawArgs)) {
    throw new InvalidParamsError("search arguments must be an object");
  }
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
    ...(subpath !== undefined ? { subpath } : {}),
    ...(glob !== undefined ? { glob } : {}),
    ...(filesOnly !== undefined ? { filesOnly } : {}),
    ...(contextLines !== undefined ? { contextLines } : {}),
    ...(maxHits !== undefined ? { maxHits } : {}),
  };
}

export function validateReadLinesInput(rawArgs: unknown): ReadLinesToolInput {
  if (!isPlainRecord(rawArgs)) {
    throw new InvalidParamsError("read_lines arguments must be an object");
  }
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

export function validateGitDiffInput(rawArgs: unknown): GitDiffToolInput {
  if (rawArgs === undefined) {
    return {};
  }
  if (!isPlainRecord(rawArgs)) {
    throw new InvalidParamsError("git_diff arguments must be an object");
  }
  assertAllowedKeys(rawArgs, GIT_DIFF_KEYS, TOOL_GIT_DIFF);

  const staged = readOptionalBoolean(rawArgs, "staged", TOOL_GIT_DIFF);
  const baseRef = readOptionalString(rawArgs, "baseRef", TOOL_GIT_DIFF);
  const commit = readOptionalString(rawArgs, "commit", TOOL_GIT_DIFF);
  const statOnly = readOptionalBoolean(rawArgs, "statOnly", TOOL_GIT_DIFF);

  validateGitDiffRefs({ staged, baseRef, commit });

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
    ...(paths !== undefined ? { paths } : {}),
    ...(maxBytes !== undefined ? { maxBytes } : {}),
  };
}

export function validateOutlineInput(rawArgs: unknown): OutlineToolInput {
  if (rawArgs === undefined) {
    return {};
  }
  if (!isPlainRecord(rawArgs)) {
    throw new InvalidParamsError("outline arguments must be an object");
  }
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
