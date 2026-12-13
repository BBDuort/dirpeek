import {
  ALLOWED_TOOL_NAMES,
  AUTH_BEARER_PREFIX,
  RELAY_SECRET_ENV_VAR,
  SERVER_NAME,
  SERVER_VERSION,
} from "@dirpeek/shared";
import {
  NEWLINE_CHAR,
  ZERO,
} from "../constants.js";
import type { RelayAuditEvent } from "../relay/types.js";
import {
  buildRelayHttpBaseUrl,
  buildRelayMcpEndpointShape,
} from "../relay/url.js";
import {
  AUDIT_BYTE_UNIT,
  AUDIT_MS_UNIT,
  AUDIT_NOTIFY_TAG,
  AUDIT_PART_SPACE,
  AUDIT_SEPARATOR,
  AUDIT_STATUS_ERR_LABEL,
  AUDIT_STATUS_OK_LABEL,
  CLI_TIMESTAMP_TIME_END,
  CLI_TIMESTAMP_TIME_START,
  ENV_VAR_RELAY_DIR,
  MASKED_SECRET_DISPLAY,
  TERMINAL_CONTROL_PATTERN,
} from "./constants.js";

function sanitizeSingleLine(value: string): string {
  return value
    .replace(TERMINAL_CONTROL_PATTERN, AUDIT_PART_SPACE)
    .trim();
}

function formatClockTime(isoTimestamp: string): string {
  if (isoTimestamp.length >= CLI_TIMESTAMP_TIME_END) {
    return isoTimestamp.slice(CLI_TIMESTAMP_TIME_START, CLI_TIMESTAMP_TIME_END);
  }
  return sanitizeSingleLine(isoTimestamp);
}

export function maskSecret(_secret: string): string {
  return MASKED_SECRET_DISPLAY;
}

export function redactSecretFromText(text: string, secret: string): string {
  if (secret.length === ZERO) {
    return sanitizeSingleLine(text);
  }
  return sanitizeSingleLine(text.replaceAll(secret, MASKED_SECRET_DISPLAY));
}

export function formatVersionText(): string {
  return `${SERVER_NAME} v${SERVER_VERSION}`;
}

export function formatHelpText(): string {
  return [
    `${formatVersionText()} - strictly read-only local-to-web folder bridge`,
    "",
    "Usage:",
    "  dirpeek [directory]         Latch a folder to your Cloudflare relay (default: current directory)",
    "  dirpeek setup               Deploy your private Cloudflare relay and configure dirpeek automatically",
    "  dirpeek url [options]       Show, copy, or reveal your sticky MCP URL",
    "  dirpeek init [options]      Manually configure relay URL and DIRPEEK_SECRET",
    "  dirpeek --help | -h         Show this help message",
    "  dirpeek --version | -v      Show version",
    "",
    "Environment overrides:",
    "  DIRPEEK_CONFIG              Override path to config.json",
    "  DIRPEEK_RELAY_URL           Override configured relay URL",
    `  ${RELAY_SECRET_ENV_VAR}              Override configured relay secret`,
    `  ${ENV_VAR_RELAY_DIR}           Override path to the relay directory for setup`,
  ].join(NEWLINE_CHAR);
}

export function formatInitHelpText(): string {
  return [
    "Usage:",
    "  dirpeek init [--relay-url <url>] [--secret <secret> | --generate-secret]",
    "",
    "Options:",
    "  --relay-url <url>           Deployed Cloudflare relay URL (http(s):// or ws(s)://)",
    "  --secret <secret>           Existing DIRPEEK_SECRET matching your Cloudflare Worker",
    "  --generate-secret           Generate a new 32-byte random hex secret",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatSetupHelpText(): string {
  return [
    "Usage:",
    "  dirpeek setup [--help | -h]",
    "",
    "Automatically signs in to Cloudflare (if needed), deploys your private",
    "dirpeek relay Worker on the free tier, generates and uploads DIRPEEK_SECRET,",
    "verifies relay health, saves local configuration, and copies your sticky MCP URL.",
    "",
    "Options:",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatUrlHelpText(): string {
  return [
    "Usage:",
    "  dirpeek url [--copy | --reveal | --help | -h]",
    "",
    "Options:",
    "  (default)                   Show masked sticky MCP URL (safe for screen-sharing)",
    "  --copy                      Copy your real sticky MCP URL to the system clipboard",
    "  --reveal                    Print your real sticky MCP URL to stdout",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatMaskedUrlOutput(relayUrl: string): string {
  const mcpShape = buildRelayMcpEndpointShape(relayUrl);
  return [
    mcpShape,
    "Tip: run \"dirpeek url --copy\" to copy your full URL to the clipboard, or \"dirpeek url --reveal\" to print it.",
  ].join(NEWLINE_CHAR);
}

export function formatSetupSummary(params: {
  readonly configPath: string;
  readonly relayUrl: string;
  readonly copiedToClipboard: boolean;
}): string {
  const httpBase = buildRelayHttpBaseUrl(params.relayUrl);
  const mcpShape = buildRelayMcpEndpointShape(params.relayUrl);
  const clipboardLine = params.copiedToClipboard
    ? "Clipboard: Sticky MCP URL copied! Paste it directly into your web AI client."
    : "Clipboard: Automatic copy unavailable on this system. Run \"dirpeek url --reveal\" to view your full URL.";

  return [
    "dirpeek setup complete!",
    `Relay:     ${httpBase}`,
    `MCP URL:   ${mcpShape}`,
    `Config:    ${params.configPath}`,
    clipboardLine,
    "",
    "Next steps:",
    "  1. Paste your sticky MCP URL into your web AI client (one-time setup).",
    "  2. Run \"dirpeek\" inside any project folder to latch it (strictly read-only).",
    "  3. Anytime you need the URL again, run \"dirpeek url --copy\" or \"dirpeek url --reveal\".",
  ].join(NEWLINE_CHAR);
}

export function formatStartupBanner(params: {
  readonly canonicalRoot: string;
  readonly relayUrl: string;
  readonly wsUrl: string;
}): string {
  const mcpShape = buildRelayMcpEndpointShape(params.relayUrl);
  const toolsList = ALLOWED_TOOL_NAMES.join(", ");
  return [
    `${formatVersionText()} (strictly read-only)`,
    `Latched: ${params.canonicalRoot}`,
    `Relay:   ${params.wsUrl} (auth: ${AUTH_BEARER_PREFIX}${MASKED_SECRET_DISPLAY})`,
    `MCP URL: ${mcpShape}`,
    `Tools:   ${toolsList}`,
    "Press Ctrl+C to unlatch and exit.",
  ].join(NEWLINE_CHAR);
}

export function formatInitSummary(params: {
  readonly configPath: string;
  readonly relayUrl: string;
  readonly generatedSecret: boolean;
}): string {
  const httpBase = buildRelayHttpBaseUrl(params.relayUrl);
  const mcpShape = buildRelayMcpEndpointShape(params.relayUrl);
  const lines = [
    `Saved dirpeek configuration to ${params.configPath}`,
    `Relay:   ${httpBase}`,
    `Secret:  ${MASKED_SECRET_DISPLAY} (${params.generatedSecret ? "newly generated 32-byte hex" : "configured"})`,
    "",
    "Next steps:",
  ];

  if (params.generatedSecret) {
    lines.push(
      `  1. Copy the generated secret from ${params.configPath} and set it on your relay:`,
      `     cd relay && npx wrangler secret put ${RELAY_SECRET_ENV_VAR}`,
      `  2. Connect your web AI client to your sticky MCP endpoint:`,
      `     ${mcpShape}`,
      "  3. Latch any local folder by running `dirpeek` inside it.",
    );
  } else {
    lines.push(
      `  1. Connect your web AI client to your sticky MCP endpoint:`,
      `     ${mcpShape}`,
      "  2. Latch any local folder by running `dirpeek` inside it.",
    );
  }

  return lines.join(NEWLINE_CHAR);
}

export function formatStatusLine(
  label: string,
  message: string,
  isoTimestamp: string = new Date().toISOString(),
): string {
  const time = formatClockTime(isoTimestamp);
  return `[${time}] ${label}${AUDIT_SEPARATOR}${sanitizeSingleLine(message)}`;
}

export function formatAuditLine(event: RelayAuditEvent): string {
  const time = formatClockTime(event.timestamp);
  const status =
    event.status === "ok" ? AUDIT_STATUS_OK_LABEL : AUDIT_STATUS_ERR_LABEL;
  const action =
    event.toolName !== undefined
      ? event.toolName
      : sanitizeSingleLine(event.method);

  const parts: string[] = [`[${time}] ${status}`, action];

  const cleanSummary = sanitizeSingleLine(event.summary);
  if (cleanSummary.length > ZERO) {
    parts.push(cleanSummary);
  }

  if (event.isNotification) {
    parts.push(AUDIT_NOTIFY_TAG);
  }

  if (event.errorCode !== undefined) {
    parts.push(`code=${event.errorCode}`);
  }

  parts.push(`${event.responseBytes}${AUDIT_BYTE_UNIT}`);
  parts.push(`${event.durationMs}${AUDIT_MS_UNIT}`);

  return parts.join(AUDIT_SEPARATOR);
}
