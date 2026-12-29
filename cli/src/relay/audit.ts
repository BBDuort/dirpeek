import {
  ALLOWED_TOOL_NAMES,
  MAX_GIT_REF_LENGTH,
  MAX_SYMBOL_QUERY_LENGTH,
  MCP_METHOD_TOOLS_CALL,
  TOOL_GIT_DIFF,
  TOOL_NAME_WORKSPACES,
  TOOL_OUTLINE,
  TOOL_READ_LINES,
  TOOL_SEARCH,
  TOOL_TREE,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type ToolName,
} from "@dirpeek/shared";
import { QUERY_CONTROL_CHAR_PATTERN, ROOT_RELATIVE_PATH, ZERO } from "../constants.js";
import {
  AUDIT_COMMIT_PREFIX,
  AUDIT_LINE_RANGE_SEPARATOR,
  AUDIT_OPEN_RANGE_SUFFIX,
  AUDIT_PART_SEPARATOR,
  AUDIT_PATH_LINE_SEPARATOR,
  AUDIT_PATH_SYMBOL_SEPARATOR,
  AUDIT_SUMMARY_MAX_ITEMS,
  AUDIT_SUMMARY_SEPARATOR,
} from "./constants.js";
import type { RelayAuditEvent, RelayAuditStatus } from "./types.js";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isKnownToolName(value: unknown): value is ToolName {
  return (
    typeof value === "string" &&
    (ALLOWED_TOOL_NAMES as readonly string[]).includes(value)
  );
}

function summarizeStringList(values: readonly string[]): string {
  const shown = values.slice(ZERO, AUDIT_SUMMARY_MAX_ITEMS);
  const remaining = values.length - shown.length;
  const joined = shown.join(AUDIT_SUMMARY_SEPARATOR);
  return remaining > ZERO ? `${joined}${AUDIT_SUMMARY_SEPARATOR}+${remaining}` : joined;
}

function isSafeSelector(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length <= maxLength &&
    value.trim().length > ZERO && !QUERY_CONTROL_CHAR_PATTERN.test(value);
}

function formatReadLinesItem(rawItem: unknown): string | null {
  if (!isPlainRecord(rawItem)) {
    return null;
  }
  const filePath = rawItem["path"];
  if (typeof filePath !== "string" || filePath.length === ZERO || QUERY_CONTROL_CHAR_PATTERN.test(filePath)) {
    return null;
  }
  const symbol = rawItem["symbol"];
  if (isSafeSelector(symbol, MAX_SYMBOL_QUERY_LENGTH)) {
    return `${filePath}${AUDIT_PATH_SYMBOL_SEPARATOR}${symbol}`;
  }
  const startLine = rawItem["startLine"];
  const endLine = rawItem["endLine"];
  const hasStart = typeof startLine === "number" && Number.isInteger(startLine);
  const hasEnd = typeof endLine === "number" && Number.isInteger(endLine);
  if (hasStart && hasEnd) {
    return `${filePath}${AUDIT_PATH_LINE_SEPARATOR}${startLine}${AUDIT_LINE_RANGE_SEPARATOR}${endLine}`;
  }
  if (hasStart) {
    return `${filePath}${AUDIT_PATH_LINE_SEPARATOR}${startLine}${AUDIT_OPEN_RANGE_SUFFIX}`;
  }
  if (hasEnd) {
    return `${filePath}${AUDIT_PATH_LINE_SEPARATOR}${AUDIT_LINE_RANGE_SEPARATOR}${endLine}`;
  }
  return filePath;
}

function summarizeToolArguments(
  toolName: ToolName,
  rawArgs: unknown,
): string {
  const args = isPlainRecord(rawArgs) ? rawArgs : {};

  switch (toolName) {
    case TOOL_NAME_WORKSPACES:
      return "";
    case TOOL_TREE: {
      const subpath =
        typeof args["subpath"] === "string" && args["subpath"].length > ZERO
          ? args["subpath"]
          : ROOT_RELATIVE_PATH;
      const parts: string[] = [`subpath=${subpath}`];
      if (typeof args["glob"] === "string" && args["glob"].length > ZERO) {
        parts.push(`glob=${args["glob"]}`);
      }
      if (typeof args["depth"] === "number" && Number.isInteger(args["depth"])) {
        parts.push(`depth=${args["depth"]}`);
      }
      if (
        typeof args["maxEntries"] === "number" &&
        Number.isInteger(args["maxEntries"])
      ) {
        parts.push(`maxEntries=${args["maxEntries"]}`);
      }
      if (args["includeStats"] === true) {
        parts.push("includeStats=true");
      }
      if (args["includeGit"] === true) {
        parts.push("includeGit=true");
      }
      return parts.join(AUDIT_PART_SEPARATOR);
    }

    case TOOL_SEARCH: {
      const subpath =
        typeof args["subpath"] === "string" && args["subpath"].length > ZERO
          ? args["subpath"]
          : ROOT_RELATIVE_PATH;
      const parts: string[] = [`subpath=${subpath}`];
      if (args["mode"] === "literal" || args["mode"] === "regex") {
        parts.push(`mode=${args["mode"]}`);
      }
      if (args["ignoreCase"] === true) {
        parts.push("ignoreCase=true");
      }
      if (typeof args["glob"] === "string" && args["glob"].length > ZERO) {
        parts.push(`glob=${args["glob"]}`);
      }
      if (args["filesOnly"] === true) {
        parts.push("filesOnly=true");
      }
      if (
        typeof args["maxHits"] === "number" &&
        Number.isInteger(args["maxHits"])
      ) {
        parts.push(`maxHits=${args["maxHits"]}`);
      }
      return parts.join(AUDIT_PART_SEPARATOR);
    }

    case TOOL_READ_LINES: {
      const rawItems = args["items"];
      if (!Array.isArray(rawItems)) {
        return "";
      }
      const formatted: string[] = [];
      for (const item of rawItems) {
        const label = formatReadLinesItem(item);
        if (label !== null) {
          formatted.push(label);
        }
      }
      const summary = summarizeStringList(formatted);
      return args["lineNumbers"] === false ? `${summary}${AUDIT_PART_SEPARATOR}lineNumbers=false` : summary;
    }

    case TOOL_GIT_DIFF: {
      const staged = args["staged"] === true;
      const parts: string[] = [`staged=${String(staged)}`];
      if (typeof args["baseRef"] === "string" && args["baseRef"].length > ZERO) {
        parts.push(`baseRef=${args["baseRef"]}`);
      }
      if (isSafeSelector(args["commit"], MAX_GIT_REF_LENGTH)) {
        parts.push(`${AUDIT_COMMIT_PREFIX}${args["commit"]}`);
      }
      if (args["statOnly"] === true) {
        parts.push("statOnly=true");
      }
      if (args["includeUntracked"] === true) {
        parts.push("includeUntracked=true");
      }
      const rawPaths = args["paths"];
      if (Array.isArray(rawPaths)) {
        const stringPaths = rawPaths.filter(
          (entry): entry is string =>
            typeof entry === "string" && entry.length > ZERO,
        );
        if (stringPaths.length > ZERO) {
          parts.push(`paths=${summarizeStringList(stringPaths)}`);
        }
      }
      return parts.join(AUDIT_PART_SEPARATOR);
    }

    case TOOL_OUTLINE: {
      const subpath =
        typeof args["subpath"] === "string" && args["subpath"].length > ZERO
          ? args["subpath"]
          : ROOT_RELATIVE_PATH;
      const parts: string[] = [`subpath=${subpath}`];
      if (typeof args["glob"] === "string" && args["glob"].length > ZERO) {
        parts.push(`glob=${args["glob"]}`);
      }
      if (
        typeof args["maxFiles"] === "number" &&
        Number.isInteger(args["maxFiles"])
      ) {
        parts.push(`maxFiles=${args["maxFiles"]}`);
      }
      if (args["includeImports"] === true) {
        parts.push("includeImports=true");
      }
      return parts.join(AUDIT_PART_SEPARATOR);
    }
  }
}

export function extractAuditMetadata(request: JsonRpcRequest): {
  readonly toolName?: ToolName;
  readonly summary: string;
} {
  if (request.method !== MCP_METHOD_TOOLS_CALL || !isPlainRecord(request.params)) {
    return { summary: "" };
  }
  const rawName = request.params["name"];
  if (!isKnownToolName(rawName)) {
    return { summary: "" };
  }
  return {
    toolName: rawName,
    summary: summarizeToolArguments(rawName, request.params["arguments"]),
  };
}

export function classifyResponseAuditStatus(
  response: JsonRpcResponse | null,
): {
  readonly status: RelayAuditStatus;
  readonly errorCode?: number;
} {
  if (response === null) {
    return { status: "ok" };
  }
  if ("error" in response) {
    return {
      status: "error",
      errorCode: response.error.code,
    };
  }
  if (isPlainRecord(response.result) && response.result["isError"] === true) {
    return { status: "error" };
  }
  return { status: "ok" };
}

export function createAuditEvent(params: {
  readonly requestId: string;
  readonly request: JsonRpcRequest;
  readonly responseBytes: number;
  readonly durationMs: number;
  readonly status: RelayAuditStatus;
  readonly errorCode?: number;
  readonly isNotification: boolean;
}): RelayAuditEvent {
  const metadata = extractAuditMetadata(params.request);
  return {
    timestamp: new Date().toISOString(),
    requestId: params.requestId,
    method: params.request.method,
    ...(metadata.toolName !== undefined ? { toolName: metadata.toolName } : {}),
    summary: metadata.summary,
    responseBytes: params.responseBytes,
    durationMs: Math.max(ZERO, params.durationMs),
    status: params.status,
    ...(params.errorCode !== undefined ? { errorCode: params.errorCode } : {}),
    isNotification: params.isNotification,
  };
}
