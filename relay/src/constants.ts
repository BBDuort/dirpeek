export const ZERO = 0;
export const ONE = 1;

export const HTTP_STATUS_SWITCHING_PROTOCOLS = 101;

export const WS_READY_STATE_OPEN = 1;
export const WS_READY_STATE_CLOSING = 2;
export const WS_READY_STATE_CLOSED = 3;
export const WS_CLOSE_ABNORMAL = 1006;
export const RELAY_WS_TAG_LEGACY = "legacy";
export const FIRST_WORKSPACE_SUFFIX = 2;
export const MAX_SUPERSEDED_SESSIONS = 1024;
export const SUPERSEDED_SESSION_TTL_MS = 60000;
export const ERROR_MESSAGE_INVALID_PARAMS = "Invalid params";

export const SHA256_BYTE_LENGTH = 32;
export const HASH_ALGORITHM_SHA256 = "SHA-256";
export const UTF8_ENCODING = "utf-8";

export const HTTP_METHOD_GET = "GET";
export const HTTP_METHOD_POST = "POST";
export const HTTP_METHOD_OPTIONS = "OPTIONS";

export const HEADER_ALLOW = "Allow";
export const HEADER_CONTENT_LENGTH = "Content-Length";

export const ALLOW_HEADER_HEALTH = HTTP_METHOD_GET;
export const ALLOW_HEADER_WS = HTTP_METHOD_GET;

export const PATH_SEPARATOR = "/";
export const INTERNAL_RELAY_MCP_URL = "https://relay.internal/mcp";
export const CONTENT_LENGTH_PATTERN = /^\d+$/;

export const ERROR_MESSAGE_PAYLOAD_TOO_LARGE =
  "Payload exceeds maximum allowed size";
export const ERROR_MESSAGE_RESPONSE_TOO_LARGE = "Response exceeds maximum allowed size";
export const ERROR_MESSAGE_WORKSPACE_OFFLINE = "Workspace offline";
export const ERROR_MESSAGE_RELAY_TIMEOUT = "Relay request timed out";
export const ERROR_MESSAGE_INVALID_RESPONSE = "Invalid relay response";
export const ERROR_MESSAGE_INVALID_ENVELOPE = "Invalid relay WebSocket frame";
export const ERROR_MESSAGE_FRAME_TOO_LARGE =
  "Relay WebSocket frame exceeds maximum allowed size";
