import { NEWLINE_CHAR } from "../constants.js";
import {
  LOCAL_MCP_LOOPBACK_HOST,
  LOCAL_MCP_MAX_PORT,
  LOCAL_MCP_MIN_PORT,
} from "../temp/constants.js";
import { CLI_SECRET_RANDOM_BYTES } from "./constants.js";

export const SERVE_FILE_NAME = "serve.json";
export const SERVE_TOKEN_PLACEHOLDER = "<SERVE_TOKEN>";
export const HEX_DIGITS_PER_BYTE = 2;
export const SERVE_TOKEN_LENGTH = CLI_SECRET_RANDOM_BYTES * HEX_DIGITS_PER_BYTE;
export const SERVE_TOKEN_PATTERN = /^[a-f0-9]+$/i;
export const SERVE_PORT_PATTERN = /^\d+$/;
export const SERVE_BASE_PATTERN = /^https?:\/\/(?<authority>[^/?#@\\\s]+)(?<path>\/[^?#\\\s]*)?$/i;
export const SERVE_LOOPBACK_HOSTS = new Set([LOCAL_MCP_LOOPBACK_HOST, "localhost", "[::1]"]);
export const SERVE_AMBIGUOUS_PATH = /[\\?#%]|(?:^|\/)\.{1,2}(?:\/|$)/;
export const SERVE_TRAILING_SLASHES = /\/+$/;
export const SERVE_PORT_BUSY_CODE = "EADDRINUSE";
export const SERVE_PORT_DENIED_CODE = "EACCES";
export const SERVE_FILE_EXISTS_CODE = "EEXIST";

export const SERVE_INVALID_PORT =
  `--port must be a decimal integer from ${LOCAL_MCP_MIN_PORT} to ${LOCAL_MCP_MAX_PORT}.`;
export const SERVE_INVALID_PUBLIC_URL =
  "Use an HTTPS base URL for --public-url, or HTTP on 127.0.0.1, localhost or [::1]. Omit credentials, queries, fragments and /mcp paths.";
export const SERVE_ROTATE_REQUIRES_STICKY = "--rotate requires --sticky.";
export const SERVE_UNKNOWN_OPTION = "Unknown option for serve. Run dirpeek serve --help.";
export const SERVE_EXTRA_DIRECTORY = "dirpeek serve accepts only one directory.";
export const SERVE_INVALID_TOKEN = "Invalid serve token. Use dirpeek serve --sticky --rotate to replace it.";
export const SERVE_CONFIG_COLLISION = "DIRPEEK_CONFIG must point to a relay config file distinct from serve.json.";
export const SERVE_STORAGE_ERROR = "Cannot access serve.json. Check the config directory and file permissions.";
export const SERVE_DIRECTORY_ERROR = "Cannot open the target directory. Check its path and permissions.";
export const SERVE_BIND_BUSY = "Address already in use (EADDRINUSE).";
export const SERVE_BIND_DENIED = "Permission denied (EACCES).";
export const SERVE_BIND_FAILED = "Could not bind the loopback server.";
export const SERVE_BIND_HINT = "Choose another --port or use --port 0 for automatic selection.";
export const SERVE_COPY_FAILED = "Clipboard unavailable. Press [r] or start with --reveal to display the URL.";
export const SERVE_COPY_SUCCESS = "Copied MCP URL to clipboard.";
export const SERVE_STOPPED = "Loopback server stopped.";
export const SERVE_CONTROLS = "Controls   [c] copy URL | [r] reveal URL | [Ctrl+C] stop";
export const SERVE_BANNER_TITLE = "loopback MCP server (strictly read-only)";
export const SERVE_TUNNEL_EXAMPLES = (port: number): string =>
  `Optional TLS tunnel   tailscale funnel ${port}   or   ngrok http ${port}`;
export const SERVE_MENU_LINE =
  "  dirpeek serve [directory]      Run a loopback MCP server for local clients or your own TLS tunnel";
export const SERVE_QUICK_START =
  "  dirpeek serve                  Local HTTP without Cloudflare (see dirpeek serve --help)";
export const SERVE_USAGE =
  "  dirpeek serve [directory] [--name <alias>] [--port <n>] [--public-url <url>] [--sticky] [--rotate] [--reveal] [--help | -h]";
export const SERVE_HELP_TEXT = [
  "Usage",
  SERVE_USAGE,
  "",
  "Serve the current or selected folder read-only on 127.0.0.1 without Cloudflare.",
  "The default token expires when the server stops. The MCP URL is copied on startup.",
  "",
  "  --name <alias>, --name=<alias>    Override the folder name shown by workspaces",
  "  --port <n>, --port=<n>            TCP port from 0 to 65535 (default 0, assigned by the OS)",
  "  --public-url <url>, --public-url=<url>",
  "                                     Advertise your HTTPS base URL. HTTP is loopback only.",
  "                                     Configure your own tunnel or proxy separately.",
  "  --sticky                          Keep the token in serve.json across restarts",
  "  --rotate                          Replace the token before binding (requires --sticky)",
  "  --reveal                          Print the full URL on startup",
  "  --help, -h                        Show this help",
  "",
  SERVE_CONTROLS,
].join(NEWLINE_CHAR);
