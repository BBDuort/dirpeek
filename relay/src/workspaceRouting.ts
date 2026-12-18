import {
  ALLOWED_TOOL_NAMES,
  HTTP_STATUS_OK,
  INVALID_PARAMS,
  JSON_RPC_VERSION,
  MCP_METHOD_TOOLS_CALL,
  normalizeWorkspaceLookupKey,
  TOOL_ARG_WORKSPACE,
  TOOL_NAME_WORKSPACES,
  validateWorkspaceName,
  type JsonRpcId,
  type JsonRpcRequest,
  type McpToolCallResult,
} from "@dirpeek/shared";
import { ERROR_MESSAGE_INVALID_PARAMS, ONE, ZERO } from "./constants.js";
import {
  createMcpAcceptedResponse,
  createMcpJsonResponse,
  createMcpJsonRpcErrorResponse,
  createWorkspaceOfflineResponse,
} from "./responses.js";
import type { WorkspaceSocket } from "./workspaceSockets.js";

type WorkspaceRoute<TSocket> =
  | { readonly response: Response }
  | { readonly socket: TSocket; readonly request: JsonRpcRequest };

function invalidParams(id: JsonRpcId | undefined): Response {
  if (id === undefined) {
    return createMcpAcceptedResponse();
  }
  return createMcpJsonRpcErrorResponse(
    id,
    INVALID_PARAMS,
    ERROR_MESSAGE_INVALID_PARAMS,
    HTTP_STATUS_OK,
  );
}

function toolResponse(id: JsonRpcId | undefined, text: string, isError = false): Response {
  if (id === undefined) {
    return createMcpAcceptedResponse();
  }
  const result: McpToolCallResult = {
    content: [{ type: "text", text }],
    ...(isError ? { isError } : {}),
  };
  return createMcpJsonResponse({ jsonrpc: JSON_RPC_VERSION, id, result });
}

function isArgumentsObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sortedWorkspaces<TSocket>(
  active: ReadonlyMap<string, WorkspaceSocket<TSocket>>,
): WorkspaceSocket<TSocket>[] {
  return Array.from(active.entries())
    .sort(([a], [b]) => a === b ? ZERO : a < b ? -ONE : ONE)
    .map(([, entry]) => entry);
}

export function routeWorkspaceRequest<TSocket>(
  request: JsonRpcRequest,
  active: ReadonlyMap<string, WorkspaceSocket<TSocket>>,
): WorkspaceRoute<TSocket> {
  const toolCall = request.method === MCP_METHOD_TOOLS_CALL;
  const id = toolCall ? request.id : request.id ?? null;
  const toolName = request.params?.name;
  const args = request.params?.arguments;
  if (toolCall && (
    !ALLOWED_TOOL_NAMES.some((name) => name === toolName) ||
    (args !== undefined && !isArgumentsObject(args))
  )) {
    return { response: invalidParams(id) };
  }
  if (toolCall && toolName === TOOL_NAME_WORKSPACES) {
    if (isArgumentsObject(args) && Object.keys(args).length !== ZERO) {
      return { response: invalidParams(id) };
    }
    const names = sortedWorkspaces(active).map(({ workspace }) => workspace);
    const text = names.length === ZERO
      ? "No workspaces are currently latched."
      : `${TOOL_NAME_WORKSPACES} (${names.length}):\n${names.join("\n")}`;
    return { response: toolResponse(id, text) };
  }

  if (
    toolCall &&
    isArgumentsObject(args) && Object.hasOwn(args, TOOL_ARG_WORKSPACE)
  ) {
    const { [TOOL_ARG_WORKSPACE]: name, ...toolArgs } = args;
    if (!validateWorkspaceName(name)) {
      return { response: invalidParams(id) };
    }
    if (active.size === ZERO) {
      return { response: createWorkspaceOfflineResponse(id) };
    }
    const target = active.get(normalizeWorkspaceLookupKey(name));
    if (target) {
      return {
        socket: target.socket,
        request: { ...request, params: { ...request.params, arguments: toolArgs } },
      };
    }
    const names = sortedWorkspaces(active).map(({ workspace }) => workspace);
    const text = `Workspace "${name}" is not latched. Active workspaces: ${names.join(", ")}.`;
    return { response: toolResponse(id, text, true) };
  }

  const sorted = sortedWorkspaces(active);
  const [first] = sorted;
  if (!first) {
    return { response: createWorkspaceOfflineResponse(id) };
  }
  if (toolCall && sorted.length > ONE) {
    const names = sorted.map(({ workspace }) => workspace);
    const text = `Multiple workspaces are latched: ${names.join(", ")}. Pass "${TOOL_ARG_WORKSPACE}" to choose one.`;
    return { response: toolResponse(id, text, true) };
  }
  return { socket: first.socket, request };
}
