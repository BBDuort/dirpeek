import {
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
  MAX_WORKSPACE_NAME_LENGTH,
  READ_ONLY_TOOL_ANNOTATIONS,
  TOOL_ARG_WORKSPACE,
  TOOL_GIT_DIFF,
  TOOL_NAME_WORKSPACES,
  TOOL_OUTLINE,
  TOOL_READ_LINES,
  TOOL_SEARCH,
  TOOL_TREE,
  WORKSPACE_NAME_PATTERN,
  type McpToolDefinition,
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

export * from "./validators.js";

const WORKSPACE_SELECTOR = {
  type: "string",
  minLength: ONE,
  maxLength: MAX_WORKSPACE_NAME_LENGTH,
  pattern: WORKSPACE_NAME_PATTERN,
  description: "Name from workspaces. Required if multiple.",
} as const;

export const MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    name: TOOL_TREE,
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
    description: "Bounded, filtered tree. Folded directories count direct children.",
    inputSchema: {
      type: "object",
      properties: {
        [TOOL_ARG_WORKSPACE]: WORKSPACE_SELECTOR,
        subpath: {
          type: "string",
          description: "Workspace-relative POSIX directory.",
        },
        glob: {
          type: "string",
          description:
            "POSIX glob keeps files and ancestors. Slashes match workspace-relative paths.",
          minLength: ONE,
          maxLength: MAX_GLOB_PATTERN_LENGTH,
        },
        depth: {
          type: "integer",
          description: "Depth limit.",
          default: DEFAULT_TREE_DEPTH,
          minimum: MIN_TREE_DEPTH,
          maximum: MAX_TREE_DEPTH,
        },
        maxEntries: {
          type: "integer",
          description: "Entry limit.",
          default: DEFAULT_TREE_ENTRIES,
          minimum: MIN_TREE_ENTRIES,
          maximum: MAX_TREE_ENTRIES,
        },
        includeStats: {
          type: "boolean",
          description: "File bytes plus line counts for scannable text.",
          default: false,
        },
        includeGit: {
          type: "boolean",
          description:
            "Fenced Git branch, head, status, stats, recent commits and incomplete/unavailable flags.",
          default: false,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: TOOL_SEARCH,
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
    description:
      "Search allowed text by line. Merged, bounded previews by file: L1* match, L2: context (1-based).",
    inputSchema: {
      type: "object",
      properties: {
        [TOOL_ARG_WORKSPACE]: WORKSPACE_SELECTOR,
        pattern: {
          type: "string",
          description: "Literal substring or regex per line.",
          minLength: ONE,
          maxLength: MAX_SEARCH_PATTERN_LENGTH,
        },
        mode: {
          type: "string",
          description: "Pattern syntax.",
          enum: ["literal", "regex"],
          default: "literal",
        },
        ignoreCase: {
          type: "boolean",
          description: "Case-insensitive matching.",
          default: false,
        },
        subpath: {
          type: "string",
          description: "Relative file or directory.",
        },
        glob: {
          type: "string",
          description: "POSIX file glob, e.g. src/**/*.{ts,tsx}.",
          minLength: ONE,
          maxLength: MAX_GLOB_PATTERN_LENGTH,
        },
        filesOnly: {
          type: "boolean",
          description: "Only count and first line per matching file.",
          default: false,
        },
        contextLines: {
          type: "integer",
          description: "Lines on each side.",
          default: DEFAULT_SEARCH_CONTEXT_LINES,
          minimum: MIN_SEARCH_CONTEXT_LINES,
          maximum: MAX_SEARCH_CONTEXT_LINES,
        },
        maxHits: {
          type: "integer",
          description: "Matching line limit, or file limit with filesOnly.",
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
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
    description:
      "Batch 1-based inclusive ranges or whole outline symbols. Oversized lines give UTF-8 previews and continuation hints.",
    inputSchema: {
      type: "object",
      properties: {
        [TOOL_ARG_WORKSPACE]: WORKSPACE_SELECTOR,
        lineNumbers: {
          type: "boolean",
          description: "L<number>: labels. False for raw lines.",
          default: DEFAULT_LINE_NUMBERS,
        },
        items: {
          type: "array",
          description:
            `Up to ${MAX_READ_BATCH_ITEMS} items. Ranges default to ${DEFAULT_READ_LINES_LIMIT} lines, cap ${MAX_LINES_PER_FILE} per item.`,
          minItems: MIN_READ_BATCH_ITEMS,
          maxItems: MAX_READ_BATCH_ITEMS,
          items: {
            type: "object",
            properties: {
              path: {
                type: "string",
                description: "Workspace-relative POSIX file.",
                minLength: ONE,
              },
              symbol: {
                type: "string",
                description:
                  "Exact symbol or Markdown heading (Parent.name, Parent::name or Parent:name allowed). Omit startLine and endLine.",
                minLength: ONE,
                maxLength: MAX_SYMBOL_QUERY_LENGTH,
              },
              startLine: {
                type: "integer",
                description: "First line (default 1).",
                minimum: FIRST_LINE_NUMBER,
              },
              endLine: {
                type: "integer",
                description: "Last line (clamps to EOF).",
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
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
    description:
      "Read-only unified diff excluding denied and ignored paths. Working tree by default. Choose at most one of staged=true, baseRef, commit.",
    inputSchema: {
      type: "object",
      properties: {
        [TOOL_ARG_WORKSPACE]: WORKSPACE_SELECTOR,
        staged: {
          type: "boolean",
          description: "Show index changes.",
          default: false,
        },
        baseRef: {
          type: "string",
          description: "Compare commit, branch or tag to working tree.",
          minLength: ONE,
          maxLength: MAX_GIT_REF_LENGTH,
        },
        commit: {
          type: "string",
          description: "Ref or hash vs first parent (empty tree for root).",
          minLength: ONE,
          maxLength: MAX_GIT_REF_LENGTH,
        },
        statOnly: {
          type: "boolean",
          description: "Fenced stats only.",
          default: false,
        },
        includeUntracked: {
          type: "boolean",
          description:
            "Include synthetic new-file patches or stats for fenced untracked text files (working tree or baseRef; disallowed with staged=true or commit).",
          default: false,
        },
        paths: {
          type: "array",
          description: "Literal workspace-relative paths, including deletions and rename sources.",
          items: {
            type: "string",
            minLength: ONE,
          },
        },
        maxBytes: {
          type: "integer",
          description: "UTF-8 diff byte limit.",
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
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
    description:
      "Signatures for TS/JS, Python, Rust, Luau, Go, C/C++, Kotlin, Java, C#, and Markdown ATX headings (.md, .markdown); 1-based ranges, no bodies.",
    inputSchema: {
      type: "object",
      properties: {
        [TOOL_ARG_WORKSPACE]: WORKSPACE_SELECTOR,
        subpath: {
          type: "string",
          description: "Workspace-relative POSIX file or directory.",
        },
        glob: {
          type: "string",
          description: "POSIX file glob, e.g. **/*.{c,h}.",
          minLength: ONE,
          maxLength: MAX_GLOB_PATTERN_LENGTH,
        },
        maxFiles: {
          type: "integer",
          description: "Supported file limit.",
          default: DEFAULT_OUTLINE_MAX_FILES,
          minimum: MIN_OUTLINE_FILES,
          maximum: MAX_OUTLINE_FILES,
        },
        includeImports: {
          type: "boolean",
          description: "Bounded unique import targets per file.",
          default: false,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: TOOL_NAME_WORKSPACES,
    annotations: READ_ONLY_TOOL_ANNOTATIONS,
    description: "List currently latched workspace names.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];
