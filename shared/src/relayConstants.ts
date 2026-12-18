export const RELAY_ROUTE_MCP = "/mcp";
export const RELAY_MCP_PATH_PREFIX = "/mcp/";
export const RELAY_ROUTE_WS = "/ws";
export const RELAY_ROUTE_HEALTH = "/health";

export const RELAY_SECRET_ENV_VAR = "DIRPEEK_SECRET";
export const HEADER_AUTHORIZATION = "Authorization";
export const HEADER_CONTENT_TYPE = "Content-Type";
export const HEADER_UPGRADE = "Upgrade";
export const HEADER_DIRPEEK_SESSION_ID = "X-Dirpeek-Session-Id";
export const HEADER_DIRPEEK_RECONNECT = "X-Dirpeek-Reconnect";
export const HEADER_DIRPEEK_WORKSPACE = "X-Dirpeek-Workspace";
export const HEADER_DIRPEEK_WORKSPACE_KEY = "X-Dirpeek-Workspace-Key";
export const HEADER_DIRPEEK_WORKSPACE_EXPLICIT = "X-Dirpeek-Workspace-Explicit";
export const HEADER_DIRPEEK_ASSIGNED_WORKSPACE = "X-Dirpeek-Assigned-Workspace";
export const HEADER_CACHE_CONTROL = "Cache-Control";
export const HEADER_X_ROBOTS_TAG = "X-Robots-Tag";
export const HEADER_ACCESS_CONTROL_ALLOW_ORIGIN = "Access-Control-Allow-Origin";
export const HEADER_ACCESS_CONTROL_ALLOW_METHODS = "Access-Control-Allow-Methods";
export const HEADER_ACCESS_CONTROL_ALLOW_HEADERS = "Access-Control-Allow-Headers";
export const HEADER_ACCESS_CONTROL_MAX_AGE = "Access-Control-Max-Age";

export const AUTH_BEARER_PREFIX = "Bearer ";
export const CONTENT_TYPE_JSON = "application/json; charset=utf-8";
export const CONTENT_TYPE_JSON_MEDIA = "application/json";
export const CONTENT_TYPE_PARAM_SEPARATOR = ";";
export const UTF8_DECODER_ENCODING = "utf-8";
export const WEBSOCKET_UPGRADE_VALUE = "websocket";
export const RELAY_WS_RECONNECT_HEADER_VALUE = "1";
export const RELAY_WS_WORKSPACE_EXPLICIT_HEADER_VALUE = "1";
export const RELAY_WS_MAX_SESSION_ID_LENGTH = 128;

export const CACHE_CONTROL_NO_STORE = "no-store";
export const X_ROBOTS_TAG_NOINDEX = "noindex, nofollow, noarchive";
export const RELAY_SECURITY_HEADERS = {
  [HEADER_CACHE_CONTROL]: CACHE_CONTROL_NO_STORE,
  [HEADER_X_ROBOTS_TAG]: X_ROBOTS_TAG_NOINDEX,
} as const;

export const CORS_ALLOW_ORIGIN_ALL = "*";
export const CORS_ALLOW_METHODS_MCP = "POST, OPTIONS";
export const CORS_ALLOW_HEADERS_MCP =
  "Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version";
export const CORS_MAX_AGE_SECONDS = 86400;

export const RELAY_REQUEST_TIMEOUT_MS = 15000;
export const MAX_RELAY_PAYLOAD_BYTES = 262144;
export const MAX_RELAY_FRAME_BYTES = MAX_RELAY_PAYLOAD_BYTES;
export const RELAY_WS_HEARTBEAT_INTERVAL_MS = 30000;
export const RELAY_WS_PONG_TIMEOUT_MS = 10000;
export const RELAY_WS_HANDSHAKE_TIMEOUT_MS = 10000;
export const RELAY_WS_PING_MESSAGE = "ping";
export const RELAY_WS_PONG_MESSAGE = "pong";

export const WS_CLOSE_NORMAL = 1000;
export const WS_CLOSE_GOING_AWAY = 1001;
export const WS_CLOSE_POLICY_VIOLATION = 1008;
export const WS_CLOSE_MESSAGE_TOO_BIG = 1009;
export const WS_CLOSE_INTERNAL_ERROR = 1011;
export const WS_CLOSE_REPLACED_BY_NEW_SESSION = 4001;
export const WS_CLOSE_WORKSPACE_NAME_CONFLICT = 4002;
export const WS_CLOSE_REASON_REPLACED = "Replaced by new CLI session";
export const WS_CLOSE_REASON_WORKSPACE_NAME_CONFLICT =
  "Workspace name already in use. Choose another --name.";
export const WS_CLOSE_REASON_SHUTDOWN = "CLI shutting down";

export const RELAY_ENVELOPE_MCP_REQUEST = "mcp_request";
export const RELAY_ENVELOPE_MCP_RESPONSE = "mcp_response";
export const RELAY_ENVELOPE_PING = "ping";
export const RELAY_ENVELOPE_PONG = "pong";
export const RELAY_ENVELOPE_ERROR = "relay_error";

export const RELAY_DO_SINGLETON_NAME = "default";
export const RELAY_WS_TAG_CLI = "cli";

export const ERROR_MESSAGE_UNSUPPORTED_MEDIA_TYPE =
  "Content-Type must be application/json";
export const ERROR_MESSAGE_PARSE_ERROR = "Parse error";
export const ERROR_MESSAGE_INVALID_REQUEST = "Invalid Request";
