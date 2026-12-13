import { NEWLINE_CHAR } from "../constants.js";
import { CLI_EXIT_OK } from "./constants.js";
import { CliConfigError } from "./errors.js";
import {
  WRANGLER_SUBCOMMAND_LOGIN,
  WRANGLER_SUBCOMMAND_WHOAMI,
} from "./setupConstants.js";
import type { CliIo, WranglerRunner } from "./types.js";
import {
  extractWranglerAccountIds,
  isWranglerAuthenticated,
} from "./wranglerOutput.js";

export interface WranglerAuthInfo {
  readonly accountIds: readonly string[];
}

export interface EnsureWranglerAuthenticatedParams {
  readonly runWrangler: WranglerRunner;
  readonly relayDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly io: CliIo;
  readonly nonInteractiveErrorMessage: string;
  readonly loginFailedErrorMessage: string;
  readonly verifyAccountAfterLogin?: boolean;
}

function writeLine(stream: NodeJS.WritableStream, line: string): void {
  stream.write(`${line}${NEWLINE_CHAR}`);
}

export async function ensureWranglerAuthenticated(
  params: EnsureWranglerAuthenticatedParams,
): Promise<WranglerAuthInfo> {
  writeLine(params.io.stdout, "Checking Cloudflare account authentication...");
  const whoamiResult = await params.runWrangler({
    args: [WRANGLER_SUBCOMMAND_WHOAMI],
    cwd: params.relayDir,
    env: params.env,
    mode: "capture",
    io: params.io,
  });

  if (isWranglerAuthenticated(whoamiResult)) {
    return {
      accountIds: extractWranglerAccountIds(whoamiResult),
    };
  }

  if (!params.io.isInteractive) {
    throw new CliConfigError(params.nonInteractiveErrorMessage);
  }

  writeLine(
    params.io.stdout,
    "Cloudflare session expired or not signed in. Opening a browser window to sign into your Cloudflare account...",
  );
  const loginResult = await params.runWrangler({
    args: [WRANGLER_SUBCOMMAND_LOGIN],
    cwd: params.relayDir,
    env: params.env,
    mode: "interactive",
    io: params.io,
  });
  if (loginResult.exitCode !== CLI_EXIT_OK) {
    throw new CliConfigError(params.loginFailedErrorMessage);
  }

  if (params.verifyAccountAfterLogin === true) {
    const postLoginWhoami = await params.runWrangler({
      args: [WRANGLER_SUBCOMMAND_WHOAMI],
      cwd: params.relayDir,
      env: params.env,
      mode: "capture",
      io: params.io,
    });
    if (isWranglerAuthenticated(postLoginWhoami)) {
      return {
        accountIds: extractWranglerAccountIds(postLoginWhoami),
      };
    }
  }

  return {
    accountIds: extractWranglerAccountIds(loginResult),
  };
}
