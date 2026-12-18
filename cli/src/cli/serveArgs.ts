import { ONE, POSIX_SEPARATOR, QUERY_CONTROL_CHAR_PATTERN, ZERO } from "../constants.js";
import { PROTOCOL_HTTP, RELAY_MCP_PATH_SEGMENT } from "../relay/constants.js";
import {
  LOCAL_MCP_EPHEMERAL_PORT,
  LOCAL_MCP_MAX_PORT,
  LOCAL_MCP_MIN_PORT,
} from "../temp/constants.js";
import {
  COMMAND_SERVE,
  FLAG_HELP_LONG,
  FLAG_HELP_SHORT,
  FLAG_NAME,
  FLAG_PORT,
  FLAG_PREFIX,
  FLAG_PUBLIC_URL,
  FLAG_REVEAL,
  FLAG_ROTATE,
  FLAG_STICKY,
} from "./constants.js";
import { CliUsageError } from "./errors.js";
import {
  SERVE_AMBIGUOUS_PATH,
  SERVE_BASE_PATTERN,
  SERVE_EXTRA_DIRECTORY,
  SERVE_INVALID_PORT,
  SERVE_INVALID_PUBLIC_URL,
  SERVE_LOOPBACK_HOSTS,
  SERVE_PORT_PATTERN,
  SERVE_ROTATE_REQUIRES_STICKY,
  SERVE_TRAILING_SLASHES,
  SERVE_UNKNOWN_OPTION,
} from "./serveConstants.js";
import type { ParsedCliCommand } from "./types.js";
import { isNameFlag, parseWorkspaceName } from "./workspaceArgs.js";

function parsePort(value: string): number {
  const port = Number(value);
  if (!SERVE_PORT_PATTERN.test(value) || port < LOCAL_MCP_MIN_PORT || port > LOCAL_MCP_MAX_PORT) {
    throw new CliUsageError(SERVE_INVALID_PORT);
  }
  return port;
}

function normalizePublicUrl(value: string): string {
  const parts = SERVE_BASE_PATTERN.exec(value)?.groups;
  if (!parts || QUERY_CONTROL_CHAR_PATTERN.test(value)) {
    throw new CliUsageError(SERVE_INVALID_PUBLIC_URL);
  }

  let url: URL;
  let decodedPath: string;
  try {
    url = new URL(value);
    decodedPath = decodeURIComponent(parts.path ?? "");
  } catch {
    throw new CliUsageError(SERVE_INVALID_PUBLIC_URL);
  }

  const authority = parts.authority?.toLowerCase();
  const host = url.hostname;
  if (
    authority?.endsWith(":") ||
    (url.protocol === PROTOCOL_HTTP &&
      (!SERVE_LOOPBACK_HOSTS.has(host) ||
        (authority !== host && !authority?.startsWith(`${host}:`)))) ||
    QUERY_CONTROL_CHAR_PATTERN.test(decodedPath) ||
    SERVE_AMBIGUOUS_PATH.test(decodedPath) ||
    decodedPath.toLowerCase().split(POSIX_SEPARATOR).includes(RELAY_MCP_PATH_SEGMENT)
  ) {
    throw new CliUsageError(SERVE_INVALID_PUBLIC_URL);
  }
  return url.href.replace(SERVE_TRAILING_SLASHES, "");
}

export function parseServeArgs(args: readonly string[]): ParsedCliCommand {
  let directory: string | undefined;
  let workspaceName: string | undefined;
  let port = LOCAL_MCP_EPHEMERAL_PORT;
  let publicUrl: string | undefined;
  let sticky = false;
  let rotate = false;
  let reveal = false;

  for (let index = ZERO; index < args.length; index += ONE) {
    const arg = args[index]!;
    if (arg === FLAG_HELP_LONG || arg === FLAG_HELP_SHORT) {
      return { kind: "serve_help" };
    }
    if (isNameFlag(arg)) {
      workspaceName = parseWorkspaceName(arg, args[index + ONE]);
      if (arg === FLAG_NAME) {
        index += ONE;
      }
    } else if (arg === FLAG_STICKY) {
      sticky = true;
    } else if (arg === FLAG_ROTATE) {
      rotate = true;
    } else if (arg === FLAG_REVEAL) {
      reveal = true;
    } else if (arg === FLAG_PORT || arg.startsWith(`${FLAG_PORT}=`)) {
      port = parsePort(arg === FLAG_PORT ? args[++index] ?? "" : arg.slice(FLAG_PORT.length + ONE));
    } else if (arg === FLAG_PUBLIC_URL || arg.startsWith(`${FLAG_PUBLIC_URL}=`)) {
      publicUrl = normalizePublicUrl(
        arg === FLAG_PUBLIC_URL ? args[++index] ?? "" : arg.slice(FLAG_PUBLIC_URL.length + ONE),
      );
    } else if (arg.startsWith(FLAG_PREFIX)) {
      throw new CliUsageError(SERVE_UNKNOWN_OPTION);
    } else if (directory !== undefined) {
      throw new CliUsageError(SERVE_EXTRA_DIRECTORY);
    } else {
      directory = arg;
    }
  }

  if (rotate && !sticky) {
    throw new CliUsageError(SERVE_ROTATE_REQUIRES_STICKY);
  }
  return {
    kind: COMMAND_SERVE,
    ...(workspaceName !== undefined ? { workspaceName } : {}),
    ...(directory !== undefined ? { directory } : {}),
    ...(publicUrl !== undefined ? { publicUrl } : {}),
    port,
    sticky,
    rotate,
    reveal,
  };
}
