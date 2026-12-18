import type { McpToolAnnotations } from "./types.js";

export const MCP_PROTOCOL_VERSION = "2025-03-26";
export const JSON_RPC_VERSION = "2.0";
export const SERVER_NAME = "dirpeek";
export const SERVER_VERSION = "0.8.0";

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;
export const WORKSPACE_OFFLINE = -32001;
export const RELAY_TIMEOUT = -32002;

export const JSON_RPC_ERROR_CODES = {
  PARSE_ERROR,
  INVALID_REQUEST,
  METHOD_NOT_FOUND,
  INVALID_PARAMS,
  INTERNAL_ERROR,
  WORKSPACE_OFFLINE,
  RELAY_TIMEOUT,
} as const;

export const HTTP_STATUS_OK = 200;
export const HTTP_STATUS_ACCEPTED = 202;
export const HTTP_STATUS_NO_CONTENT = 204;
export const HTTP_STATUS_BAD_REQUEST = 400;
export const HTTP_STATUS_UNAUTHORIZED = 401;
export const HTTP_STATUS_FORBIDDEN = 403;
export const HTTP_STATUS_NOT_FOUND = 404;
export const HTTP_STATUS_METHOD_NOT_ALLOWED = 405;
export const HTTP_STATUS_PAYLOAD_TOO_LARGE = 413;
export const HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE = 415;
export const HTTP_STATUS_UPGRADE_REQUIRED = 426;
export const HTTP_STATUS_SERVICE_UNAVAILABLE = 503;
export const HTTP_STATUS_GATEWAY_TIMEOUT = 504;

export const MCP_METHOD_INITIALIZE = "initialize";
export const MCP_METHOD_INITIALIZED_NOTIFICATION = "notifications/initialized";
export const MCP_METHOD_PING = "ping";
export const MCP_METHOD_TOOLS_LIST = "tools/list";
export const MCP_METHOD_TOOLS_CALL = "tools/call";

export const READ_ONLY_TOOL_ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} satisfies McpToolAnnotations);

export const TOOL_TREE = "tree";
export const TOOL_SEARCH = "search";
export const TOOL_READ_LINES = "read_lines";
export const TOOL_GIT_DIFF = "git_diff";
export const TOOL_OUTLINE = "outline";
export const TOOL_NAME_WORKSPACES = "workspaces";
export const TOOL_ARG_WORKSPACE = "workspace";

export const DEFAULT_WORKSPACE_NAME = "default";
export const MAX_WORKSPACE_NAME_LENGTH = 64;
export const MAX_WORKSPACE_KEY_LENGTH = 128;

export const ALLOWED_TOOL_NAMES = [
  TOOL_TREE,
  TOOL_SEARCH,
  TOOL_READ_LINES,
  TOOL_GIT_DIFF,
  TOOL_OUTLINE,
  TOOL_NAME_WORKSPACES,
] as const;

export const DEFAULT_TREE_DEPTH = 4;
export const MAX_TREE_DEPTH = 8;
export const DEFAULT_TREE_ENTRIES = 200;
export const MAX_TREE_ENTRIES = 500;
export const MAX_TREE_GIT_RECENT_COMMITS = 5;
export const MAX_TREE_GIT_STATUS_ENTRIES = 100;
export const MAX_TREE_GIT_DIFF_STAT_BYTES = 4096;

export const DEFAULT_SEARCH_MAX_HITS = 50;
export const MAX_SEARCH_HITS = 100;
export const DEFAULT_SEARCH_CONTEXT_LINES = 2;
export const MAX_SEARCH_CONTEXT_LINES = 5;
export const MAX_SEARCH_PATTERN_LENGTH = 256;
export const MAX_SEARCH_LINE_CHARS = 500;
export const LINE_TRUNCATION_MARKER = "...[truncated]";

export const MAX_READ_BATCH_ITEMS = 8;
export const DEFAULT_READ_LINES_LIMIT = 200;
export const DEFAULT_LINE_NUMBERS = true;
export const MAX_SYMBOL_QUERY_LENGTH = 256;
export const MAX_SYMBOL_HINTS = 15;
export const MAX_LINES_PER_FILE = 400;

export const DEFAULT_RESPONSE_BYTE_BUDGET = 65536;
export const MAX_RESPONSE_BYTE_BUDGET = 98304;

export const MAX_SCANNABLE_FILE_BYTES = 1048576;
export const BINARY_SNIFF_BYTES = 8192;
export const MAX_GITIGNORE_FILE_BYTES = 262144;

export const GIT_DIFF_TIMEOUT_MS = 5000;
export const MAX_GIT_DIFF_UNTRACKED_FILES = 100;
export const MAX_GIT_REF_LENGTH = 256;

export const DEFAULT_OUTLINE_MAX_FILES = 30;
export const MAX_OUTLINE_FILES = 100;
export const MAX_OUTLINE_SYMBOLS_PER_FILE = 100;
export const MAX_OUTLINE_IMPORTS_PER_FILE = 30;
export const MAX_GLOB_PATTERN_LENGTH = 256;

export const SECRET_DENYLIST_PATTERNS = [
  ".env",
  ".env.*",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "id_rsa*",
  "id_ed25519*",
  "credentials.json",
  ".git",
  "node_modules",
] as const;

export const SECRET_DENIED_DIRECTORIES = [
  ".git",
  "node_modules",
] as const;

export const SECRET_DENIED_EXACT_NAMES = [
  ".env",
  "credentials.json",
] as const;

export const SECRET_DENIED_PREFIXES = [
  ".env.",
  "id_rsa",
  "id_ed25519",
] as const;

export const SECRET_DENIED_SUFFIXES = [
  ".pem",
  ".key",
  ".p12",
  ".pfx",
] as const;
