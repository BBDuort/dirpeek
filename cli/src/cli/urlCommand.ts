import { NEWLINE_CHAR } from "../constants.js";
import {
  buildRelayMcpEndpointShape,
  buildRelayStickyMcpUrl,
} from "../relay/url.js";
import { copyTextToClipboard } from "./clipboard.js";
import { resolveEffectiveConfig } from "./config.js";
import {
  CLI_EXIT_OK,
  ERROR_MESSAGE_CLIPBOARD_UNAVAILABLE,
} from "./constants.js";
import { CliConfigError } from "./errors.js";
import { formatMaskedUrlOutput } from "./format.js";
import type {
  CliIo,
  ClipboardCopier,
  UrlCommandOptions,
} from "./types.js";

export interface RunUrlCommandParams {
  readonly command: UrlCommandOptions;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly io: CliIo;
  readonly copyToClipboard?: ClipboardCopier;
}

export async function runUrlCommand(
  params: RunUrlCommandParams,
): Promise<number> {
  const config = await resolveEffectiveConfig({
    env: params.env,
    platform: params.platform,
    homeDir: params.homeDir,
  });

  switch (params.command.mode) {
    case "masked": {
      params.io.stdout.write(
        `${formatMaskedUrlOutput(config.relayUrl)}${NEWLINE_CHAR}`,
      );
      return CLI_EXIT_OK;
    }

    case "copy": {
      const copyToClipboard = params.copyToClipboard ?? copyTextToClipboard;
      const stickyUrl = buildRelayStickyMcpUrl(config.relayUrl, config.secret);
      const result = await copyToClipboard(stickyUrl, {
        platform: params.platform,
        env: params.env,
      });
      if (!result.copied) {
        throw new CliConfigError(ERROR_MESSAGE_CLIPBOARD_UNAVAILABLE);
      }
      const maskedShape = buildRelayMcpEndpointShape(config.relayUrl);
      params.io.stdout.write(
        `Copied sticky MCP URL (${maskedShape}) to clipboard.${NEWLINE_CHAR}`,
      );
      return CLI_EXIT_OK;
    }

    case "reveal": {
      const stickyUrl = buildRelayStickyMcpUrl(config.relayUrl, config.secret);
      params.io.stdout.write(`${stickyUrl}${NEWLINE_CHAR}`);
      return CLI_EXIT_OK;
    }
  }
}
