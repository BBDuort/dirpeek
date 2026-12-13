import {
  CONTENT_TYPE_JSON_MEDIA,
  CONTENT_TYPE_PARAM_SEPARATOR,
  ERROR_MESSAGE_INVALID_REQUEST,
  ERROR_MESSAGE_PARSE_ERROR,
  ERROR_MESSAGE_UNSUPPORTED_MEDIA_TYPE,
  HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
  UTF8_DECODER_ENCODING,
} from "@dirpeek/shared";

export const LOCAL_MCP_LOOPBACK_HOST = "127.0.0.1";
export const LOCAL_MCP_EPHEMERAL_PORT = 0;
export const LOCAL_MCP_MIN_PORT = 0;
export const LOCAL_MCP_MAX_PORT = 65535;

export const LOCAL_MCP_HTTP_PROTOCOL = "http://";
export const LOCAL_MCP_HOST_PORT_SEPARATOR = ":";
export const LOCAL_MCP_URL_PARSE_BASE = "http://127.0.0.1";
export const LOCAL_MCP_DOUBLE_PATH_SEPARATOR = "//";
export const LOCAL_MCP_QUERY_SEPARATOR = "?";

export const LOCAL_MCP_HTTP_METHOD_GET = "GET";
export const LOCAL_MCP_HTTP_METHOD_POST = "POST";
export const LOCAL_MCP_HTTP_METHOD_OPTIONS = "OPTIONS";

export const LOCAL_MCP_HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE =
  HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE;

export const LOCAL_MCP_HEADER_ALLOW = "Allow";
export const LOCAL_MCP_HEADER_CONNECTION = "Connection";
export const LOCAL_MCP_HEADER_CONTENT_LENGTH = "Content-Length";
export const LOCAL_MCP_HEADER_AUTHORIZATION_LOWER = "authorization";
export const LOCAL_MCP_HEADER_CONTENT_TYPE_LOWER = "content-type";
export const LOCAL_MCP_HEADER_CONTENT_LENGTH_LOWER = "content-length";
export const LOCAL_MCP_CONNECTION_CLOSE = "close";
export const LOCAL_MCP_ALLOW_HEADER_HEALTH = LOCAL_MCP_HTTP_METHOD_GET;

export const LOCAL_MCP_CONTENT_TYPE_JSON_MEDIA = CONTENT_TYPE_JSON_MEDIA;
export const LOCAL_MCP_CONTENT_TYPE_PARAM_SEPARATOR =
  CONTENT_TYPE_PARAM_SEPARATOR;
export const LOCAL_MCP_CONTENT_LENGTH_PATTERN = /^\d+$/;

export const LOCAL_MCP_HASH_ALGORITHM_SHA256 = "sha256";
export const LOCAL_MCP_UTF8_DECODER_LABEL = UTF8_DECODER_ENCODING;

export const LOCAL_MCP_ERROR_EMPTY_TOKEN =
  "Local MCP session token must be a non-empty string";
export const LOCAL_MCP_ERROR_INVALID_PORT =
  "Local MCP server port must be an integer between 0 and 65535";
export const LOCAL_MCP_ERROR_INVALID_MAX_PAYLOAD =
  "Local MCP server maxPayloadBytes must be a positive integer";
export const LOCAL_MCP_ERROR_INVALID_BOUND_ADDRESS =
  "Failed to determine bound local loopback address";
export const LOCAL_MCP_ERROR_UNSUPPORTED_MEDIA_TYPE =
  ERROR_MESSAGE_UNSUPPORTED_MEDIA_TYPE;
export const LOCAL_MCP_ERROR_PARSE_ERROR = ERROR_MESSAGE_PARSE_ERROR;
export const LOCAL_MCP_ERROR_INVALID_REQUEST = ERROR_MESSAGE_INVALID_REQUEST;
export const LOCAL_MCP_ERROR_PAYLOAD_TOO_LARGE =
  "Payload exceeds maximum allowed size";
export const LOCAL_MCP_ERROR_RESPONSE_TOO_LARGE =
  "MCP response exceeds maximum allowed size";
export const LOCAL_MCP_ERROR_DISPATCH_FAILED =
  "Local MCP request execution failed";
