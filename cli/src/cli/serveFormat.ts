import { ALLOWED_TOOL_NAMES } from "@dirpeek/shared";
import { HEX_RADIX, NEWLINE_CHAR, ZERO } from "../constants.js";
import type { LocalMcpEndpointInfo } from "../temp/types.js";
import { MASKED_SECRET_DISPLAY } from "./constants.js";
import { formatVersionText, redactSecretFromText } from "./format.js";
import {
  SERVE_BANNER_TITLE,
  SERVE_CONTROLS,
  SERVE_COPY_FAILED,
  SERVE_COPY_SUCCESS,
  SERVE_TUNNEL_EXAMPLES,
} from "./serveConstants.js";

export function createServeRedactor(token: string): (text: string) => string {
  const pattern = Array.from(token, (digit) =>
    `(?:${digit}|%${digit.charCodeAt(ZERO).toString(HEX_RADIX)})`,
  ).join("");
  const encodedToken = new RegExp(pattern, "g");
  return (text) => redactSecretFromText(text.replace(encodedToken, MASKED_SECRET_DISPLAY), token);
}

export function formatServeBanner(params: {
  readonly root: string;
  readonly workspaceName: string;
  readonly endpoint: LocalMcpEndpointInfo;
  readonly maskedUrl: string;
  readonly filePath?: string;
  readonly revealedUrl?: string;
  readonly copied: boolean;
  readonly redact: (text: string) => string;
}): string {
  const { port, baseUrl } = params.endpoint;
  const mode = params.filePath ? `sticky (${params.redact(params.filePath)})` : "ephemeral";
  const lines = [
    `${formatVersionText()} - ${SERVE_BANNER_TITLE}`,
    `Folder     ${params.redact(params.root)}`,
    `Workspace  ${params.redact(params.workspaceName)}`,
    `Tools      ${ALLOWED_TOOL_NAMES.join(", ")}`,
    `Listening  ${baseUrl}`,
    `Token      ${mode}`,
    `MCP URL    ${params.maskedUrl}`,
  ];
  if (params.revealedUrl) {
    lines.push(`Full URL   ${params.revealedUrl}`);
  }
  lines.push(
    params.copied ? SERVE_COPY_SUCCESS : SERVE_COPY_FAILED,
    "",
    SERVE_TUNNEL_EXAMPLES(port),
    SERVE_CONTROLS,
  );
  return lines.join(NEWLINE_CHAR);
}
