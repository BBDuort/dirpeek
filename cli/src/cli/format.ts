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
import { ENV_VAR_CLOUDFLARED_PATH } from "../temp/cloudflaredConstants.js";
import type { CloudflaredSource } from "../temp/cloudflaredTypes.js";
import { buildTempMcpEndpointShape } from "../temp/tunnelOutput.js";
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
import { SERVE_MENU_LINE, SERVE_QUICK_START, SERVE_USAGE } from "./serveConstants.js";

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

export function formatCommandMenuText(): string {
  return [
    `${formatVersionText()} - strictly read-only local-to-web folder bridge`,
    "",
    "Commands:",
    "  dirpeek temp [directory]       Share a folder with an instant one-time link (no account needed)",
    "  dirpeek perma [directory]      Share a folder on your permanent Cloudflare relay (guided first-run setup)",
    SERVE_MENU_LINE,
    "  dirpeek perma update           Update your deployed Cloudflare relay Worker in-place (keeps sticky URL)",
    "  dirpeek perma rotate [--yes]   Rotate DIRPEEK_SECRET in-place and revoke old MCP URLs",
    "  dirpeek perma reset [--yes]    Delete your remote Cloudflare relay Worker and local config.json",
    "  dirpeek setup [--update]       Prepare local config folder and install/update cloudflared",
    "  dirpeek url [--copy|--reveal]  Show, copy, or reveal your sticky MCP URL",
    "  dirpeek init [options]         Manually configure relay URL and DIRPEEK_SECRET",
    "  dirpeek --help | -h            Show detailed help and environment variables",
    "  dirpeek --version | -v         Show version",
    "",
    "Quick start:",
    "  dirpeek temp                   Instant read-only link for the current folder",
    "  dirpeek perma                  Permanent sticky link (hot-swap across folders anytime)",
    SERVE_QUICK_START,
  ].join(NEWLINE_CHAR);
}

export function formatHelpText(): string {
  return [
    `${formatVersionText()} - strictly read-only local-to-web folder bridge`,
    "",
    "Usage:",
    "  dirpeek                        Show the command menu",
    "  dirpeek temp [directory]       Share a folder with an instant one-time link (no account needed)",
    "  dirpeek perma [directory]      Latch a folder to your permanent Cloudflare relay (sets up on first run)",
    SERVE_MENU_LINE,
    "  dirpeek perma update           Redeploy the Cloudflare relay Worker in-place without changing your secret",
    "  dirpeek perma rotate [--yes]   Rotate DIRPEEK_SECRET in-place and copy your new sticky MCP URL",
    "  dirpeek perma reset [--yes]    Delete remote dirpeek-relay Worker and remove local config.json",
    "  dirpeek setup [--update]       Prepare local config directory and install/update cloudflared",
    "  dirpeek url [options]          Show, copy, or reveal your sticky MCP URL",
    "  dirpeek init [options]         Manually configure relay URL and DIRPEEK_SECRET",
    "  dirpeek --help | -h            Show this help message",
    "  dirpeek --version | -v         Show version",
    "",
    SERVE_USAGE,
    "",
    "Environment overrides:",
    "  DIRPEEK_CONFIG                 Override path to config.json",
    "  DIRPEEK_RELAY_URL              Override configured relay URL",
    `  ${RELAY_SECRET_ENV_VAR}                 Override configured relay secret`,
    `  ${ENV_VAR_RELAY_DIR}              Override path to the relay directory for Cloudflare setup/reset`,
    `  ${ENV_VAR_CLOUDFLARED_PATH}       Override path to the cloudflared binary`,
  ].join(NEWLINE_CHAR);
}

export function formatPermaHelpText(): string {
  return [
    "Usage:",
    "  dirpeek perma [directory] [--help | -h]",
    "  dirpeek perma update [--help | -h]",
    "  dirpeek perma rotate [--yes | -y | --help | -h]",
    "  dirpeek perma reset [--yes | -y | --help | -h]",
    "",
    "Latches a folder (default: current directory) to your permanent private Cloudflare relay.",
    "On first run, guides you to create a free Cloudflare Workers relay or connect an existing one,",
    "then stays latched immediately.",
    "",
    "Subcommands:",
    "  update                      Update your deployed Cloudflare relay Worker in-place (keeps sticky URL)",
    "  rotate                      Rotate DIRPEEK_SECRET in-place and revoke old MCP URLs",
    "  reset                       Delete the remote dirpeek-relay Worker and remove local config.json",
    "",
    "Options:",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatPermaUpdateHelpText(): string {
  return [
    "Usage:",
    "  dirpeek perma update [--help | -h]",
    "",
    "Redeploys your Cloudflare relay Worker (dirpeek-relay) in-place from the bundled relay code",
    "without touching DIRPEEK_SECRET or config.json, so your existing sticky MCP URL keeps working.",
    "",
    "Options:",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatPermaRotateHelpText(): string {
  return [
    "Usage:",
    "  dirpeek perma rotate [--yes | -y | --help | -h]",
    "",
    "Generates a new 256-bit DIRPEEK_SECRET, uploads it to your Cloudflare Worker in-place,",
    "updates local config.json, and copies the new sticky MCP URL to your clipboard.",
    "Old MCP URLs stop working immediately.",
    "",
    "Options:",
    "  --yes | -y                  Skip interactive confirmation prompt",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatPermaResetHelpText(): string {
  return [
    "Usage:",
    "  dirpeek perma reset [--yes | -y | --help | -h]",
    "",
    "Deletes your remote Cloudflare Worker (dirpeek-relay) via Wrangler and removes local config.json,",
    "while keeping your local cloudflared binary intact for \"dirpeek temp\".",
    "",
    "Options:",
    "  --yes | -y                  Skip interactive confirmation prompt",
    "  --help | -h                 Show this help message",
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
    "  dirpeek setup [--update | --help | -h]",
    "",
    "Prepares your local dirpeek config directory and ensures cloudflared is ready",
    "inside dirpeek's private config folder (no cloud account required).",
    "",
    "Options:",
    "  --update                    Force re-download the latest official cloudflared binary",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatTempHelpText(): string {
  return [
    "Usage:",
    "  dirpeek temp [directory] [--reveal | --help | -h]",
    "",
    "Starts a strictly read-only local MCP server and opens a one-time",
    "trycloudflare.com Quick Tunnel for the chosen folder (default: current directory).",
    "",
    "Options:",
    "  --reveal                    Print the full one-time MCP URL to stdout",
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

function describeCloudflaredSource(
  source: CloudflaredSource,
  binaryPath: string,
): string {
  switch (source) {
    case "env":
      return `Using configured cloudflared (${binaryPath})`;
    case "managed":
      return `Ready (${binaryPath})`;
    case "path":
      return `Found on system PATH (${binaryPath})`;
    case "downloaded":
      return `Installed into ${binaryPath}`;
  }
}

export function formatLightweightSetupSummary(params: {
  readonly configDir: string;
  readonly cloudflaredPath: string;
  readonly cloudflaredSource: CloudflaredSource;
  readonly updated?: boolean;
}): string {
  const tunnelStatus =
    params.updated === true
      ? `Updated (${params.cloudflaredPath})`
      : describeCloudflaredSource(
          params.cloudflaredSource,
          params.cloudflaredPath,
        );
  const heading =
    params.updated === true
      ? "dirpeek setup --update complete! (cloudflared updated)"
      : "dirpeek setup complete! (no cloud account needed)";
  return [
    heading,
    `Config dir:  ${params.configDir}`,
    `cloudflared: ${tunnelStatus}`,
    "",
    "Quickstart:",
    "  dirpeek temp [folder]  - instant one-time read-only link for any folder (no account needed)",
    "  dirpeek perma [folder] - permanent sticky link on your own free Cloudflare account (hot-swap anytime)",
    "  Ctrl+C                 - stop sharing and close the link immediately anytime",
  ].join(NEWLINE_CHAR);
}

export function formatTempStartupBanner(params: {
  readonly canonicalRoot: string;
  readonly publicBaseUrl: string;
  readonly publicMcpUrl: string;
  readonly copiedToClipboard: boolean;
  readonly reveal: boolean;
}): string {
  const mcpShape = buildTempMcpEndpointShape(params.publicBaseUrl);
  const toolsList = ALLOWED_TOOL_NAMES.join(", ");
  const clipboardLine = params.copiedToClipboard
    ? "Clipboard: One-time MCP URL copied! Ready to paste."
    : params.reveal
      ? "Clipboard: Automatic copy unavailable on this system (full URL printed above)."
      : "Clipboard: Automatic copy unavailable on this system. Press [r] to reveal now or re-run with \"dirpeek temp --reveal\".";

  const lines = [
    `${formatVersionText()} - temporary session (strictly read-only)`,
    `Latched:   ${params.canonicalRoot}`,
    `Tools:     ${toolsList}`,
    `MCP URL:   ${mcpShape}`,
  ];

  if (params.reveal) {
    lines.push(`Full URL:  ${params.publicMcpUrl}`);
  }

  lines.push(
    clipboardLine,
    "",
    "How to connect:",
    "  - Gemini:  Connected Apps -> MCP -> paste URL -> Next",
    "  - ChatGPT: Custom MCP -> paste URL -> set Authentication to No authentication",
    "Controls:  [c] copy URL | [r] reveal URL | [Ctrl+C] stop and kill link",
  );

  return lines.join(NEWLINE_CHAR);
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
    "Permanent Cloudflare relay ready!",
    `Relay:     ${httpBase}`,
    `MCP URL:   ${mcpShape}`,
    `Config:    ${params.configPath}`,
    clipboardLine,
    "",
    "How to connect (one-time setup):",
    "  - Gemini:  Connected Apps -> MCP -> paste URL -> Next",
    "  - ChatGPT: Custom MCP -> paste URL -> set Authentication to No authentication",
    "  - Anytime: run \"dirpeek url --copy\" or \"dirpeek url --reveal\" to get your sticky URL again.",
  ].join(NEWLINE_CHAR);
}

export function formatPermaExistingSummary(params: {
  readonly configPath: string;
  readonly relayUrl: string;
  readonly copiedToClipboard: boolean;
}): string {
  const httpBase = buildRelayHttpBaseUrl(params.relayUrl);
  const mcpShape = buildRelayMcpEndpointShape(params.relayUrl);
  const clipboardLine = params.copiedToClipboard
    ? "Clipboard: Sticky MCP URL copied! Ready to paste."
    : "Clipboard: Automatic copy unavailable on this system. Run \"dirpeek url --reveal\" to view your full URL.";

  return [
    "Saved existing Cloudflare relay configuration.",
    `Relay:     ${httpBase}`,
    `MCP URL:   ${mcpShape}`,
    `Config:    ${params.configPath}`,
    clipboardLine,
  ].join(NEWLINE_CHAR);
}

export type PermaResetResourceStatus = "deleted" | "removed" | "already_absent";

export function formatPermaResetSummary(params: {
  readonly workerName: string;
  readonly configPath: string;
  readonly remoteStatus: "deleted" | "already_absent";
  readonly localStatus: "removed" | "already_absent";
}): string {
  const remoteLine =
    params.remoteStatus === "deleted"
      ? `Deleted "${params.workerName}" from Cloudflare`
      : `Not found on Cloudflare (already absent)`;
  const localLine =
    params.localStatus === "removed"
      ? `Removed ${params.configPath}`
      : `Not found (${params.configPath} already absent)`;

  return [
    "Permanent relay reset complete.",
    `Remote Worker: ${remoteLine}`,
    `Local config:  ${localLine}`,
    "Preserved:     Local cloudflared binary left untouched so \"dirpeek temp\" keeps working.",
    "Next step:     Run \"dirpeek perma\" anytime to set up a new permanent relay.",
  ].join(NEWLINE_CHAR);
}

export function formatPermaUpdateSummary(params: {
  readonly relayUrl: string;
}): string {
  const httpBase = buildRelayHttpBaseUrl(params.relayUrl);
  const mcpShape = buildRelayMcpEndpointShape(params.relayUrl);
  return [
    "Permanent Cloudflare relay updated in-place!",
    `Relay:     ${httpBase}`,
    `MCP URL:   ${mcpShape} (unchanged)`,
    "Secret:    Unchanged (existing Gemini/ChatGPT connector keeps working without edits).",
  ].join(NEWLINE_CHAR);
}

export function formatPermaRotateSummary(params: {
  readonly configPath: string;
  readonly relayUrl: string;
  readonly copiedToClipboard: boolean;
  readonly hasEnvSecretOverride: boolean;
}): string {
  const httpBase = buildRelayHttpBaseUrl(params.relayUrl);
  const mcpShape = buildRelayMcpEndpointShape(params.relayUrl);
  const clipboardLine = params.copiedToClipboard
    ? "Clipboard: New sticky MCP URL copied! Paste it into Gemini/ChatGPT to reconnect."
    : "Clipboard: Automatic copy unavailable on this system. Run \"dirpeek url --reveal\" to view your new URL.";

  const lines = [
    "Permanent relay secret rotated!",
    `Relay:     ${httpBase}`,
    `MCP URL:   ${mcpShape}`,
    `Config:    ${params.configPath}`,
    clipboardLine,
    "Revoked:   Previous MCP URLs using the old secret are now revoked immediately.",
    "Next step: Update your Gemini/ChatGPT MCP connector with the new URL.",
  ];

  if (params.hasEnvSecretOverride) {
    lines.push(
      `Warning:   ${RELAY_SECRET_ENV_VAR} is set in your environment and will override ${params.configPath} until updated or unset.`,
    );
  }

  return lines.join(NEWLINE_CHAR);
}

export function formatStartupBanner(params: {
  readonly canonicalRoot: string;
  readonly relayUrl: string;
  readonly wsUrl: string;
}): string {
  const mcpShape = buildRelayMcpEndpointShape(params.relayUrl);
  const toolsList = ALLOWED_TOOL_NAMES.join(", ");
  return [
    `${formatVersionText()} - permanent relay (strictly read-only)`,
    `Latched:   ${params.canonicalRoot}`,
    `Relay:     ${params.wsUrl} (auth: ${AUTH_BEARER_PREFIX}${MASKED_SECRET_DISPLAY})`,
    `MCP URL:   ${mcpShape}`,
    `Tools:     ${toolsList}`,
    "Connect:   Gemini (Connected Apps -> MCP -> Next) | ChatGPT (Authentication -> No authentication)",
    "Controls:  [c] copy URL | [r] reveal URL | [Ctrl+C] unlatch and exit",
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
      "  3. Latch any local folder by running `dirpeek perma` inside it.",
    );
  } else {
    lines.push(
      `  1. Connect your web AI client to your sticky MCP endpoint:`,
      `     ${mcpShape}`,
      "  2. Latch any local folder by running `dirpeek perma` inside it.",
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
