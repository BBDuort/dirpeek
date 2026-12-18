import path from "node:path";
import {
  INTERNAL_ERROR,
  INVALID_PARAMS,
  INVALID_REQUEST,
  JSON_RPC_VERSION,
  MCP_METHOD_INITIALIZE,
  MCP_METHOD_INITIALIZED_NOTIFICATION,
  MCP_METHOD_PING,
  MCP_METHOD_TOOLS_CALL,
  MCP_METHOD_TOOLS_LIST,
  MCP_PROTOCOL_VERSION,
  METHOD_NOT_FOUND,
  sanitizeWorkspaceName,
  SERVER_NAME,
  SERVER_VERSION,
  TOOL_GIT_DIFF,
  TOOL_NAME_WORKSPACES,
  TOOL_OUTLINE,
  TOOL_READ_LINES,
  TOOL_SEARCH,
  TOOL_TREE,
  validateWorkspaceName,
  type JsonRpcErrorResponse,
  type JsonRpcId,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type JsonRpcSuccessResponse,
  type McpInitializeResult,
  type McpToolCallResult,
  type McpToolsListResult,
} from "@dirpeek/shared";
import {
  ERROR_MESSAGE_INTERNAL_WORKSPACE_READ,
  ONE,
  ZERO,
} from "../constants.js";
import { InvalidParamsError, SecurityFenceError, ToolExecutionError } from "../errors.js";
import { createWorkspaceFence, type WorkspaceFence } from "../security/workspaceFence.js";
import { executeGitDiffTool } from "../tools/gitDiff.js";
import { executeOutlineTool } from "../tools/outline/index.js";
import { executeReadLinesTool } from "../tools/readLines.js";
import { executeSearchTool } from "../tools/search.js";
import { executeTreeTool } from "../tools/tree.js";
import { presentGitDiff, presentOutline, presentReadLines, presentTree } from "./present.js";
import { presentSearch } from "./presentSearch.js";
import {
  assertValidToolName,
  MCP_TOOL_DEFINITIONS,
  validateGitDiffInput,
  validateOutlineInput,
  validateReadLinesInput,
  validateSearchInput,
  validateTreeInput,
  validateWorkspacesInput,
} from "./schemas.js";

export interface McpDispatcher {
  readonly canonicalRoot: string;
  readonly workspaceName: string;
  dispatch(rawRequest: unknown): Promise<JsonRpcResponse | null>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidJsonRpcId(value: unknown): value is JsonRpcId {
  return (
    value === null ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function makeSuccessResponse(id: JsonRpcId, result: unknown): JsonRpcSuccessResponse {
  return {
    jsonrpc: JSON_RPC_VERSION,
    id,
    result,
  };
}

function makeErrorResponse(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcErrorResponse {
  return {
    jsonrpc: JSON_RPC_VERSION,
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  };
}

function makeToolSuccessResult(text: string): McpToolCallResult {
  return {
    content: [
      {
        type: "text",
        text,
      },
    ],
  };
}

function makeToolErrorResult(message: string): McpToolCallResult {
  return {
    content: [
      {
        type: "text",
        text: message,
      },
    ],
    isError: true,
  };
}

function parseJsonRpcRequest(rawRequest: unknown): JsonRpcRequest {
  if (!isPlainRecord(rawRequest)) {
    throw new Error("Request must be a JSON-RPC object");
  }
  if (rawRequest["jsonrpc"] !== JSON_RPC_VERSION) {
    throw new Error(`jsonrpc must be "${JSON_RPC_VERSION}"`);
  }
  const method = rawRequest["method"];
  if (typeof method !== "string" || method.length < ONE) {
    throw new Error("method must be a non-empty string");
  }
  if (rawRequest["id"] !== undefined && !isValidJsonRpcId(rawRequest["id"])) {
    throw new Error("id must be string, number, or null");
  }
  if (rawRequest["params"] !== undefined && !isPlainRecord(rawRequest["params"])) {
    throw new Error("params must be an object");
  }

  return {
    jsonrpc: JSON_RPC_VERSION,
    ...(rawRequest["id"] !== undefined ? { id: rawRequest["id"] as JsonRpcId } : {}),
    method,
    ...(rawRequest["params"] !== undefined
      ? { params: rawRequest["params"] as Record<string, unknown> }
      : {}),
  };
}

async function handleToolsCall(
  fence: WorkspaceFence,
  workspaceName: string,
  params: Record<string, unknown> | undefined,
): Promise<McpToolCallResult> {
  if (!isPlainRecord(params)) {
    throw new InvalidParamsError("tools/call requires a params object");
  }

  const toolName = assertValidToolName(params["name"]);
  const rawArguments = params["arguments"];

  try {
    switch (toolName) {
      case TOOL_NAME_WORKSPACES:
        validateWorkspacesInput(rawArguments);
        return makeToolSuccessResult(`${TOOL_NAME_WORKSPACES} (${ONE}):\n${workspaceName}`);
      case TOOL_TREE: {
        const input = validateTreeInput(rawArguments, workspaceName);
        const result = await executeTreeTool(fence, input);
        return makeToolSuccessResult(presentTree(result));
      }
      case TOOL_SEARCH: {
        const input = validateSearchInput(rawArguments, workspaceName);
        const result = await executeSearchTool(fence, input);
        return makeToolSuccessResult(presentSearch(result));
      }
      case TOOL_READ_LINES: {
        const input = validateReadLinesInput(rawArguments, workspaceName);
        const result = await executeReadLinesTool(fence, input);
        const text = presentReadLines(result);
        const allFailed = result.remainingItems === ZERO && result.items.every(item => item.error !== undefined);
        return allFailed ? makeToolErrorResult(text) : makeToolSuccessResult(text);
      }
      case TOOL_GIT_DIFF: {
        const input = validateGitDiffInput(rawArguments, workspaceName);
        const result = await executeGitDiffTool(fence, input);
        return makeToolSuccessResult(presentGitDiff(result, input.maxBytes));
      }
      case TOOL_OUTLINE: {
        const input = validateOutlineInput(rawArguments, workspaceName);
        const result = await executeOutlineTool(fence, input);
        return makeToolSuccessResult(presentOutline(result));
      }
    }
  } catch (error) {
    if (error instanceof SecurityFenceError || error instanceof ToolExecutionError) {
      return makeToolErrorResult(error.message);
    }
    throw error;
  }
}

export async function createMcpDispatcher(
  workspaceRoot: string,
  options: { readonly workspaceName?: string } = {},
): Promise<McpDispatcher> {
  if (options.workspaceName !== undefined && !validateWorkspaceName(options.workspaceName)) {
    throw new InvalidParamsError("Invalid workspace name");
  }
  const fence = await createWorkspaceFence(workspaceRoot);
  const workspaceName = options.workspaceName ?? sanitizeWorkspaceName(path.basename(fence.canonicalRoot));

  return {
    workspaceName,
    canonicalRoot: fence.canonicalRoot,
    async dispatch(rawRequest: unknown): Promise<JsonRpcResponse | null> {
      const candidateId =
        isPlainRecord(rawRequest) && isValidJsonRpcId(rawRequest["id"])
          ? rawRequest["id"]
          : null;

      let request: JsonRpcRequest;
      try {
        request = parseJsonRpcRequest(rawRequest);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Invalid JSON-RPC request";
        return makeErrorResponse(candidateId, INVALID_REQUEST, message);
      }

      const isNotification = request.id === undefined;
      const responseId: JsonRpcId = request.id ?? null;

      try {
        switch (request.method) {
          case MCP_METHOD_INITIALIZE: {
            const initResult: McpInitializeResult = {
              protocolVersion: MCP_PROTOCOL_VERSION,
              capabilities: { tools: {} },
              serverInfo: {
                name: SERVER_NAME,
                version: SERVER_VERSION,
              },
            };
            return isNotification ? null : makeSuccessResponse(responseId, initResult);
          }

          case MCP_METHOD_INITIALIZED_NOTIFICATION: {
            return null;
          }

          case MCP_METHOD_PING: {
            return isNotification ? null : makeSuccessResponse(responseId, {});
          }

          case MCP_METHOD_TOOLS_LIST: {
            const listResult: McpToolsListResult = {
              tools: MCP_TOOL_DEFINITIONS,
            };
            return isNotification ? null : makeSuccessResponse(responseId, listResult);
          }

          case MCP_METHOD_TOOLS_CALL: {
            const callResult = await handleToolsCall(fence, workspaceName, request.params);
            return isNotification ? null : makeSuccessResponse(responseId, callResult);
          }

          default: {
            return isNotification
              ? null
              : makeErrorResponse(
                  responseId,
                  METHOD_NOT_FOUND,
                  `Method not found: ${request.method}`,
                );
          }
        }
      } catch (error) {
        if (error instanceof InvalidParamsError) {
          return isNotification ? null : makeErrorResponse(responseId, INVALID_PARAMS, error.message);
        }
        return isNotification
          ? null
          : makeErrorResponse(
              responseId,
              INTERNAL_ERROR,
              ERROR_MESSAGE_INTERNAL_WORKSPACE_READ,
            );
      }
    },
  };
}
