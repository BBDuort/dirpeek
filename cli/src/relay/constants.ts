export const TWO = 2;

export const RELAY_RECONNECT_INITIAL_DELAY_MS = 1000;
export const RELAY_RECONNECT_MAX_DELAY_MS = 30000;
export const RELAY_RECONNECT_BACKOFF_MULTIPLIER = 2;
export const RELAY_RECONNECT_JITTER_RATIO = 0.25;
export const MIN_RECONNECT_DELAY_MS = 0;

export const RELAY_CLOSE_TIMEOUT_MS = 2000;
export const RELAY_WS_CONFIRMATION_TIMEOUT_MS = 10000;
export const RELAY_WS_MAX_BUFFER_MULTIPLIER = 2;

export const PROTOCOL_HTTP = "http:";
export const PROTOCOL_HTTPS = "https:";
export const PROTOCOL_WS = "ws:";
export const PROTOCOL_WSS = "wss:";
export const RELAY_MCP_PATH_SEGMENT = "mcp";

export const AUDIT_SUMMARY_MAX_ITEMS = 4;
export const AUDIT_SUMMARY_SEPARATOR = ", ";
export const AUDIT_PART_SEPARATOR = " ";
export const AUDIT_LINE_RANGE_SEPARATOR = "-";
export const AUDIT_PATH_LINE_SEPARATOR = ":";
export const AUDIT_PATH_SYMBOL_SEPARATOR = "#";
export const AUDIT_COMMIT_PREFIX = "commit=";
export const AUDIT_OPEN_RANGE_SUFFIX = "+";

export const ERROR_MESSAGE_INVALID_RELAY_URL =
  "Relay URL must be a valid http://, https://, ws://, or wss:// URL";
export const ERROR_MESSAGE_RELAY_URL_QUERY_FORBIDDEN =
  "Relay URL must not include query parameters";
export const ERROR_MESSAGE_RELAY_URL_CREDENTIALS_FORBIDDEN =
  "Relay URL must not include embedded username or password credentials";
export const ERROR_MESSAGE_RELAY_URL_MCP_PATH_FORBIDDEN =
  "Relay URL must be the base relay URL (e.g. https://dirpeek-relay.<subdomain>.workers.dev) without an /mcp or /mcp/<secret> path";
export const ERROR_MESSAGE_EMPTY_RELAY_SECRET =
  "Relay secret must be a non-empty string";
export const ERROR_MESSAGE_FRAME_TOO_LARGE =
  "Relay frame exceeds maximum byte size";
export const ERROR_MESSAGE_INVALID_FRAME = "Invalid relay frame";
export const ERROR_MESSAGE_RESPONSE_TOO_LARGE =
  "Relay response exceeds maximum byte size";
export const ERROR_MESSAGE_LOCAL_DISPATCH_FAILED =
  "Local MCP request execution failed";
export const ERROR_MESSAGE_AUTH_FAILED =
  "Relay rejected authentication (HTTP 401): check DIRPEEK_SECRET";
export const ERROR_MESSAGE_RELAY_NOT_FOUND =
  "Cloudflare relay Worker not found (HTTP 404)";
export const ERROR_MESSAGE_UNEXPECTED_RESPONSE_PREFIX =
  "Unexpected relay HTTP response: ";
