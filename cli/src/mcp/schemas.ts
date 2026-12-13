import {
  ALLOWED_TOOL_NAMES,
  DEFAULT_READ_LINES_LIMIT,
  DEFAULT_RESPONSE_BYTE_BUDGET,
  DEFAULT_SEARCH_CONTEXT_LINES,
  DEFAULT_SEARCH_MAX_HITS,
  DEFAULT_TREE_DEPTH,
  DEFAULT_TREE_ENTRIES,
  MAX_LINES_PER_FILE,
  MAX_READ_BATCH_ITEMS,
  MAX_RESPONSE_BYTE_BUDGET,
  MAX_SEARCH_CONTEXT_LINES,
  MAX_SEARCH_HITS,
  MAX_TREE_DEPTH,
  MAX_TREE_ENTRIES,
  TOOL_GIT_DIFF,
  TOOL_READ_LINES,
  TOOL_SEARCH,
  TOOL_TREE,
  type GitDiffToolInput,
  type McpToolDefinition,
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
  MIN_READ_BATCH_ITEMS,
  MIN_SEARCH_CONTEXT_LINES,
  MIN_SEARCH_HITS,
  MIN_TREE_DEPTH,
  MIN_TREE_ENTRIES,
  ONE,
} from "../constants.js";
import { InvalidParamsError } from "../errors.js";

export const MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    name: TOOL_TREE,
    description:
      "Return a deterministic, security-filtered directory tree bounded by depth, entry count, and byte budget.",
    inputSchema: {
      type: "object",
      properties: {
        subpath: {
          type: "string",
          description: "Optional relative POSIX directory path within the workspace.",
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
      },
      additionalProperties: false,
    },
  },
  {
    name: TOOL_SEARCH,
    description:
      "Search allowed non-binary text files in literal or regex mode with 1-based line numbers and bounded context.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: {
          type: "string",
          description: "Non-empty literal substring or regular expression to match per line.",
          minLength: ONE,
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
        contextLines: {
          type: "integer",
          description: "Number of lines of context before and after each match.",
          default: DEFAULT_SEARCH_CONTEXT_LINES,
          minimum: MIN_SEARCH_CONTEXT_LINES,
          maximum: MAX_SEARCH_CONTEXT_LINES,
        },
        maxHits: {
          type: "integer",
          description: "Maximum number of matching lines to return.",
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
      "Read bounded 1-based inclusive line ranges from up to 8 allowed non-binary files in a single batch.",
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          description: `Batch of 1 to ${MAX_READ_BATCH_ITEMS} file line-range requests (default ${DEFAULT_READ_LINES_LIMIT} lines, hard cap ${MAX_LINES_PER_FILE} lines per file).`,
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
              startLine: {
                type: "integer",
                description: "1-based inclusive start line.",
                default: FIRST_LINE_NUMBER,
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
      "Return a read-only unified diff of unstaged or staged changes, scrubbed of secrets and ignored files.",
    inputSchema: {
      type: "object",
      properties: {
        staged: {
          type: "boolean",
          description: "When true, inspect staged changes instead of working tree changes.",
          default: false,
        },
        paths: {
          type: "array",
          description: "Optional relative workspace paths to restrict the diff.",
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

const TREE_KEYS = new Set(["subpath", "depth", "maxEntries"]);
const SEARCH_KEYS = new Set(["pattern", "mode", "subpath", "contextLines", "maxHits"]);
const READ_LINES_KEYS = new Set(["items"]);
const READ_LINES_ITEM_KEYS = new Set(["path", "startLine", "endLine"]);
const GIT_DIFF_KEYS = new Set(["staged", "paths", "maxBytes"]);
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
  return {
    ...(subpath !== undefined ? { subpath } : {}),
    ...(depth !== undefined ? { depth } : {}),
    ...(maxEntries !== undefined ? { maxEntries } : {}),
  };
}

export function validateSearchInput(rawArgs: unknown): SearchToolInput {
  if (!isPlainRecord(rawArgs)) {
    throw new InvalidParamsError("search arguments must be an object");
  }
  assertAllowedKeys(rawArgs, SEARCH_KEYS, TOOL_SEARCH);
  const pattern = readRequiredNonEmptyString(rawArgs, "pattern", TOOL_SEARCH);

  let mode: SearchMode | undefined;
  if (rawArgs["mode"] !== undefined) {
    if (rawArgs["mode"] !== "literal" && rawArgs["mode"] !== "regex") {
      throw new InvalidParamsError(`"mode" in ${TOOL_SEARCH} must be "literal" or "regex"`);
    }
    mode = rawArgs["mode"];
  }

  const subpath = readOptionalString(rawArgs, "subpath", TOOL_SEARCH);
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
    ...(contextLines !== undefined ? { contextLines } : {}),
    ...(maxHits !== undefined ? { maxHits } : {}),
  };
}

export function validateReadLinesInput(rawArgs: unknown): ReadLinesToolInput {
  if (!isPlainRecord(rawArgs)) {
    throw new InvalidParamsError("read_lines arguments must be an object");
  }
  assertAllowedKeys(rawArgs, READ_LINES_KEYS, TOOL_READ_LINES);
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
    return {
      path: filePath,
      ...(startLine !== undefined ? { startLine } : {}),
      ...(endLine !== undefined ? { endLine } : {}),
    };
  });

  return { items: validatedItems };
}

export function validateGitDiffInput(rawArgs: unknown): GitDiffToolInput {
  if (rawArgs === undefined) {
    return {};
  }
  if (!isPlainRecord(rawArgs)) {
    throw new InvalidParamsError("git_diff arguments must be an object");
  }
  assertAllowedKeys(rawArgs, GIT_DIFF_KEYS, TOOL_GIT_DIFF);

  let staged: boolean | undefined;
  if (rawArgs["staged"] !== undefined) {
    if (typeof rawArgs["staged"] !== "boolean") {
      throw new InvalidParamsError(`"staged" in ${TOOL_GIT_DIFF} must be a boolean`);
    }
    staged = rawArgs["staged"];
  }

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
    ...(paths !== undefined ? { paths } : {}),
    ...(maxBytes !== undefined ? { maxBytes } : {}),
  };
}
