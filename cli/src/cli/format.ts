import {
  ALLOWED_TOOL_NAMES,
  AUTH_BEARER_PREFIX,
  RELAY_SECRET_ENV_VAR,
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
  MASKED_SECRET_DISPLAY,
  TERMINAL_CONTROL_PATTERN,
} from "./constants.js";
import { formatVersionText } from "./helpFormat.js";

export * from "./helpFormat.js";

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
  const encoded = encodeURIComponent(secret);
  const masked = encoded === secret ? text : text.replaceAll(encoded, MASKED_SECRET_DISPLAY);
  return sanitizeSingleLine(masked.replaceAll(secret, MASKED_SECRET_DISPLAY));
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
    "  dirpeek perma [folder] - share multiple folders on one permanent Cloudflare link",
    "  Ctrl+C                 - stop sharing this folder. Other permanent sessions stay active.",
  ].join(NEWLINE_CHAR);
}

export function formatTempStartupBanner(params: {
  readonly canonicalRoot: string;
  readonly workspaceName: string;
  readonly publicBaseUrl: string;
  readonly publicMcpUrl: string;
  readonly copiedToClipboard: boolean;
  readonly reveal: boolean;
  readonly redact?: (text: string) => string;
}): string {
  const redact = params.redact ?? sanitizeSingleLine;
  const mcpShape = redact(buildTempMcpEndpointShape(params.publicBaseUrl));
  const toolsList = ALLOWED_TOOL_NAMES.join(", ");
  const clipboardLine = params.copiedToClipboard
    ? "Clipboard: One-time MCP URL copied! Ready to paste."
    : params.reveal
      ? "Clipboard: Automatic copy unavailable on this system (full URL printed above)."
      : "Clipboard: Automatic copy unavailable on this system. Press [r] to reveal now or re-run with \"dirpeek temp --reveal\".";

  const lines = [
    `${formatVersionText()} - temporary session (strictly read-only)`,
    `Latched:   ${redact(params.canonicalRoot)}`,
    `Workspace: ${redact(params.workspaceName)}`,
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
    "Next step: Restart your sessions and refresh the MCP connector to discover updated tools.",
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
  readonly workspaceName: string;
  readonly relayUrl: string;
  readonly wsUrl: string;
  readonly redact?: (text: string) => string;
}): string {
  const redact = params.redact ?? sanitizeSingleLine;
  const mcpShape = redact(buildRelayMcpEndpointShape(params.relayUrl));
  const toolsList = ALLOWED_TOOL_NAMES.join(", ");
  return [
    `${formatVersionText()} - permanent relay (strictly read-only)`,
    `Folder:    ${redact(params.canonicalRoot)}`,
    `Requested workspace: ${redact(params.workspaceName)}`,
    `Relay:     ${redact(params.wsUrl)} (auth: ${AUTH_BEARER_PREFIX}${MASKED_SECRET_DISPLAY})`,
    `MCP URL:   ${mcpShape}`,
    `Tools:     ${toolsList}`,
    "Connect:   Gemini (Connected Apps -> MCP -> Next) | ChatGPT (Authentication -> No authentication)",
    "Controls:  [c] copy URL | [r] reveal URL | [Ctrl+C] stop sharing this folder",
    "Other permanent sessions stay active.",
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
