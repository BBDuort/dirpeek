import { ALLOWED_TOOL_NAMES, JSON_RPC_VERSION } from "./constants.js";

export type ToolName = (typeof ALLOWED_TOOL_NAMES)[number];

export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  jsonrpc: typeof JSON_RPC_VERSION;
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: typeof JSON_RPC_VERSION;
  id: JsonRpcId;
  result: unknown;
}

export interface JsonRpcErrorResponse {
  jsonrpc: typeof JSON_RPC_VERSION;
  id: JsonRpcId;
  error: JsonRpcErrorObject;
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

export interface JsonSchemaProperty {
  type: string;
  description?: string;
  enum?: readonly string[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  items?: JsonSchemaProperty | JsonSchemaObject;
}

export interface JsonSchemaObject {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: readonly string[];
  additionalProperties: boolean;
}

export interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: JsonSchemaObject;
  annotations: McpToolAnnotations;
}

export interface McpTextContent {
  type: "text";
  text: string;
}

export interface McpToolCallResult {
  content: readonly McpTextContent[];
  isError?: boolean;
}

export interface McpServerInfo {
  name: string;
  version: string;
}

export interface McpCapabilities {
  tools: Record<string, never>;
}

export interface McpInitializeResult {
  protocolVersion: string;
  capabilities: McpCapabilities;
  serverInfo: McpServerInfo;
}

export interface McpToolsListResult {
  tools: readonly McpToolDefinition[];
}

export interface McpToolCallParams {
  name: ToolName;
  arguments?: Record<string, unknown>;
}

export interface TreeToolInput {
  subpath?: string;
  glob?: string;
  depth?: number;
  maxEntries?: number;
  includeStats?: boolean;
  includeGit?: boolean;
}

export interface TreeGitStatusEntry {
  status: string;
  path: string;
  previousPath?: string;
}

export interface TreeGitCommitSummary {
  hash: string;
  subject: string;
}

export type TreeGitInfo =
  | {
      isGitRepository: false;
    }
  | {
      isGitRepository: true;
      branch: string | null;
      head: string | null;
      detached: boolean;
      statusEntries: readonly TreeGitStatusEntry[];
      diffStat: string;
      recentCommits: readonly TreeGitCommitSummary[];
      excludedStatusEntries: number;
      truncated: boolean;
      incomplete?: boolean;
      statusUnavailable?: boolean;
      diffStatUnavailable?: boolean;
      recentCommitsUnavailable?: boolean;
    };

export interface TreeToolOutput {
  root: string;
  tree: string;
  entryCount: number;
  truncated: boolean;
  byteLength: number;
  git?: TreeGitInfo;
}

export type SearchMode = "literal" | "regex";

export interface SearchToolInput {
  pattern: string;
  mode?: SearchMode;
  ignoreCase?: boolean;
  subpath?: string;
  glob?: string;
  filesOnly?: boolean;
  contextLines?: number;
  maxHits?: number;
}

export interface SearchHunk {
  startLine: number;
  endLine: number;
  matchLines: readonly number[];
  content: string;
  lineTruncated?: boolean;
}

export interface SearchFileMatches {
  path: string;
  hunks: readonly SearchHunk[];
}

export interface SearchFileSummary {
  path: string;
  matchCount: number;
  firstLineNumber: number;
}

export interface SearchToolOutput {
  matches: readonly SearchFileMatches[];
  files?: readonly SearchFileSummary[];
  hitCount: number;
  scannedFiles: number;
  truncated: boolean;
  byteLength: number;
}

export interface ReadLinesItemInput {
  path: string;
  symbol?: string;
  startLine?: number;
  endLine?: number;
}

export interface ReadLinesToolInput {
  items: readonly ReadLinesItemInput[];
  lineNumbers?: boolean;
}

export interface ReadLinesItemOutput {
  path: string;
  symbol?: string;
  error?: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  content: string;
  truncated: boolean;
  lineTruncated?: boolean;
  oversizedLines?: readonly number[];
  nextStartLine?: number;
}

export interface ReadLinesToolOutput {
  items: readonly ReadLinesItemOutput[];
  truncated: boolean;
  remainingItems: number;
  byteLength: number;
}

export interface GitDiffToolInput {
  staged?: boolean;
  baseRef?: string;
  commit?: string;
  statOnly?: boolean;
  includeUntracked?: boolean;
  paths?: readonly string[];
  maxBytes?: number;
}

export interface GitCommitInfo extends TreeGitCommitSummary {
  date: string;
}

export interface GitDiffToolOutput {
  isGitRepository: boolean;
  staged: boolean;
  baseRef?: string;
  commit?: string;
  commitInfo?: GitCommitInfo;
  statOnly?: boolean;
  includeUntracked?: boolean;
  diff: string;
  truncated: boolean;
  byteLength: number;
  excludedFiles: number;
  untrackedFiles?: readonly string[];
  message?: string;
}

export type OutlineLanguage =
  | "typescript"
  | "javascript"
  | "python"
  | "rust"
  | "luau"
  | "go"
  | "c"
  | "cpp"
  | "kotlin"
  | "java"
  | "csharp"
  | "markdown";

export type OutlineSymbolKind =
  | "function"
  | "method"
  | "class"
  | "interface"
  | "type"
  | "struct"
  | "enum"
  | "trait"
  | "impl"
  | "namespace"
  | "section";

export interface OutlineToolInput {
  subpath?: string;
  glob?: string;
  maxFiles?: number;
  includeImports?: boolean;
}

export interface OutlineSymbol {
  name: string;
  kind: OutlineSymbolKind;
  signature: string;
  line: number;
  endLine?: number;
  parent?: string;
}

export interface OutlineToolOutput {
  outline: string;
  fileCount: number;
  skippedFiles: number;
  truncated: boolean;
  byteLength: number;
}
