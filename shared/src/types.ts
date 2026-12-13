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

export interface McpToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: JsonSchemaObject;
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
  depth?: number;
  maxEntries?: number;
}

export interface TreeToolOutput {
  root: string;
  tree: string;
  entryCount: number;
  truncated: boolean;
  byteLength: number;
}

export type SearchMode = "literal" | "regex";

export interface SearchToolInput {
  pattern: string;
  mode?: SearchMode;
  subpath?: string;
  contextLines?: number;
  maxHits?: number;
}

export interface SearchContextLine {
  lineNumber: number;
  text: string;
}

export interface SearchHit {
  path: string;
  lineNumber: number;
  lineText: string;
  before: readonly SearchContextLine[];
  after: readonly SearchContextLine[];
}

export interface SearchToolOutput {
  hits: readonly SearchHit[];
  hitCount: number;
  scannedFiles: number;
  truncated: boolean;
  byteLength: number;
}

export interface ReadLinesItemInput {
  path: string;
  startLine?: number;
  endLine?: number;
}

export interface ReadLinesToolInput {
  items: readonly ReadLinesItemInput[];
}

export interface ReadLinesItemOutput {
  path: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  content: string;
  truncated: boolean;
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
  paths?: readonly string[];
  maxBytes?: number;
}

export interface GitDiffToolOutput {
  isGitRepository: boolean;
  staged: boolean;
  diff: string;
  truncated: boolean;
  byteLength: number;
  excludedFiles: number;
  message?: string;
}

export interface RelayRequestEnvelope {
  type: "mcp_request";
  requestId: string;
  payload: JsonRpcRequest;
}

export interface RelayResponseEnvelope {
  type: "mcp_response";
  requestId: string;
  payload: JsonRpcResponse | null;
}
