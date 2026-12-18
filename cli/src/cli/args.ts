import { ONE, ZERO } from "../constants.js";
import {
  COMMAND_HELP,
  COMMAND_INIT,
  COMMAND_PERMA,
  COMMAND_SERVE,
  COMMAND_SETUP,
  COMMAND_TEMP,
  COMMAND_URL,
  ERROR_MESSAGE_CONFLICTING_SECRET_FLAGS,
  ERROR_MESSAGE_CONFLICTING_URL_FLAGS,
  FLAG_COPY,
  FLAG_GENERATE_SECRET,
  FLAG_HELP_LONG,
  FLAG_HELP_SHORT,
  FLAG_NAME,
  FLAG_PREFIX,
  FLAG_RELAY_URL,
  FLAG_RELAY_URL_PREFIX,
  FLAG_REVEAL,
  FLAG_SECRET,
  FLAG_SECRET_PREFIX,
  FLAG_UPDATE,
  FLAG_VERSION_LONG,
  FLAG_VERSION_SHORT,
  FLAG_YES_LONG,
  FLAG_YES_SHORT,
  SUBCOMMAND_RESET,
  SUBCOMMAND_ROTATE,
  SUBCOMMAND_UPDATE,
} from "./constants.js";
import { CliUsageError } from "./errors.js";
import { parseServeArgs } from "./serveArgs.js";
import type { ParsedCliCommand } from "./types.js";
import { isNameFlag, parseWorkspaceName } from "./workspaceArgs.js";

function parseInitArgs(args: readonly string[]): ParsedCliCommand {
  let relayUrl: string | undefined;
  let secret: string | undefined;
  let generateSecret = false;

  for (let index = ZERO; index < args.length; index += ONE) {
    const token = args[index];
    if (token === undefined) {
      continue;
    }

    if (token === FLAG_HELP_LONG || token === FLAG_HELP_SHORT) {
      return { kind: "init_help" };
    }

    if (token === FLAG_RELAY_URL) {
      const next = args[index + ONE];
      if (next === undefined || next.startsWith(FLAG_PREFIX)) {
        throw new CliUsageError(`Missing value for ${FLAG_RELAY_URL}`);
      }
      relayUrl = next;
      index += ONE;
      continue;
    }

    if (token.startsWith(FLAG_RELAY_URL_PREFIX)) {
      const value = token.slice(FLAG_RELAY_URL_PREFIX.length);
      if (value.length === ZERO) {
        throw new CliUsageError(`Missing value for ${FLAG_RELAY_URL}`);
      }
      relayUrl = value;
      continue;
    }

    if (token === FLAG_SECRET) {
      const next = args[index + ONE];
      if (next === undefined || next.startsWith(FLAG_PREFIX)) {
        throw new CliUsageError(`Missing value for ${FLAG_SECRET}`);
      }
      secret = next;
      index += ONE;
      continue;
    }

    if (token.startsWith(FLAG_SECRET_PREFIX)) {
      const value = token.slice(FLAG_SECRET_PREFIX.length);
      if (value.length === ZERO) {
        throw new CliUsageError(`Missing value for ${FLAG_SECRET}`);
      }
      secret = value;
      continue;
    }

    if (token === FLAG_GENERATE_SECRET) {
      generateSecret = true;
      continue;
    }

    if (token.startsWith(FLAG_PREFIX)) {
      throw new CliUsageError(`Unknown option for init: ${token}`);
    }

    throw new CliUsageError(`Unexpected argument for init: ${token}`);
  }

  if (secret !== undefined && generateSecret) {
    throw new CliUsageError(ERROR_MESSAGE_CONFLICTING_SECRET_FLAGS);
  }

  return {
    kind: "init",
    ...(relayUrl !== undefined ? { relayUrl } : {}),
    ...(secret !== undefined ? { secret } : {}),
    generateSecret,
  };
}

function parseSetupArgs(args: readonly string[]): ParsedCliCommand {
  let update = false;

  for (let index = ZERO; index < args.length; index += ONE) {
    const token = args[index];
    if (token === undefined) {
      continue;
    }

    if (token === FLAG_HELP_LONG || token === FLAG_HELP_SHORT) {
      return { kind: "setup_help" };
    }

    if (token === FLAG_UPDATE) {
      update = true;
      continue;
    }

    if (token.startsWith(FLAG_PREFIX)) {
      throw new CliUsageError(`Unknown option for setup: ${token}`);
    }

    throw new CliUsageError(`Unexpected argument for setup: ${token}`);
  }

  return { kind: "setup", update };
}

function parseWorkspaceArgs(kind: "temp" | "perma", args: readonly string[]): ParsedCliCommand {
  let directory: string | undefined;
  let workspaceName: string | undefined;
  let reveal = false;

  for (let index = ZERO; index < args.length; index += ONE) {
    const token = args[index];
    if (token === undefined) {
      continue;
    }

    if (token === FLAG_HELP_LONG || token === FLAG_HELP_SHORT) {
      return { kind: kind === COMMAND_TEMP ? "temp_help" : "perma_help" };
    }

    if (isNameFlag(token)) {
      workspaceName = parseWorkspaceName(token, args[index + ONE]);
      if (token === FLAG_NAME) {
        index += ONE;
      }
      continue;
    }

    if (kind === COMMAND_TEMP && token === FLAG_REVEAL) {
      reveal = true;
      continue;
    }

    if (token.startsWith(FLAG_PREFIX)) {
      throw new CliUsageError(`Unknown option for ${kind}: ${token}`);
    }

    if (directory !== undefined) {
      throw new CliUsageError(`Unexpected argument for ${kind}: ${token}`);
    }
    if (
      kind === COMMAND_PERMA && workspaceName !== undefined &&
      (token === SUBCOMMAND_UPDATE || token === SUBCOMMAND_ROTATE || token === SUBCOMMAND_RESET)
    ) {
      throw new CliUsageError(`perma ${token} does not accept ${FLAG_NAME}`);
    }

    directory = token;
  }

  const target = {
    ...(directory !== undefined ? { directory } : {}),
    ...(workspaceName !== undefined ? { workspaceName } : {}),
  };
  return kind === COMMAND_TEMP ? { kind, ...target, reveal } : { kind, ...target };
}

function parseUrlArgs(args: readonly string[]): ParsedCliCommand {
  let copy = false;
  let reveal = false;

  for (let index = ZERO; index < args.length; index += ONE) {
    const token = args[index];
    if (token === undefined) {
      continue;
    }

    if (token === FLAG_HELP_LONG || token === FLAG_HELP_SHORT) {
      return { kind: "url_help" };
    }

    if (token === FLAG_COPY) {
      copy = true;
      continue;
    }

    if (token === FLAG_REVEAL) {
      reveal = true;
      continue;
    }

    if (token.startsWith(FLAG_PREFIX)) {
      throw new CliUsageError(`Unknown option for url: ${token}`);
    }

    throw new CliUsageError(`Unexpected argument for url: ${token}`);
  }

  if (copy && reveal) {
    throw new CliUsageError(ERROR_MESSAGE_CONFLICTING_URL_FLAGS);
  }

  return {
    kind: "url",
    mode: copy ? "copy" : reveal ? "reveal" : "masked",
  };
}

function parsePermaResetArgs(args: readonly string[]): ParsedCliCommand {
  let yes = false;

  for (let index = ZERO; index < args.length; index += ONE) {
    const token = args[index];
    if (token === undefined) {
      continue;
    }

    if (token === FLAG_HELP_LONG || token === FLAG_HELP_SHORT) {
      return { kind: "perma_reset_help" };
    }

    if (token === FLAG_YES_LONG || token === FLAG_YES_SHORT) {
      yes = true;
      continue;
    }

    if (token.startsWith(FLAG_PREFIX)) {
      throw new CliUsageError(`Unknown option for perma reset: ${token}`);
    }

    throw new CliUsageError(`Unexpected argument for perma reset: ${token}`);
  }

  return {
    kind: "perma_reset",
    yes,
  };
}

function parsePermaUpdateArgs(args: readonly string[]): ParsedCliCommand {
  for (let index = ZERO; index < args.length; index += ONE) {
    const token = args[index];
    if (token === undefined) {
      continue;
    }

    if (token === FLAG_HELP_LONG || token === FLAG_HELP_SHORT) {
      return { kind: "perma_update_help" };
    }

    if (token.startsWith(FLAG_PREFIX)) {
      throw new CliUsageError(`Unknown option for perma update: ${token}`);
    }

    throw new CliUsageError(`Unexpected argument for perma update: ${token}`);
  }

  return { kind: "perma_update" };
}

function parsePermaRotateArgs(args: readonly string[]): ParsedCliCommand {
  let yes = false;

  for (let index = ZERO; index < args.length; index += ONE) {
    const token = args[index];
    if (token === undefined) {
      continue;
    }

    if (token === FLAG_HELP_LONG || token === FLAG_HELP_SHORT) {
      return { kind: "perma_rotate_help" };
    }

    if (token === FLAG_YES_LONG || token === FLAG_YES_SHORT) {
      yes = true;
      continue;
    }

    if (token.startsWith(FLAG_PREFIX)) {
      throw new CliUsageError(`Unknown option for perma rotate: ${token}`);
    }

    throw new CliUsageError(`Unexpected argument for perma rotate: ${token}`);
  }

  return {
    kind: "perma_rotate",
    yes,
  };
}

function parsePermaArgs(args: readonly string[]): ParsedCliCommand {
  const first = args[ZERO];
  if (first === SUBCOMMAND_RESET) {
    return parsePermaResetArgs(args.slice(ONE));
  }
  if (first === SUBCOMMAND_UPDATE) {
    return parsePermaUpdateArgs(args.slice(ONE));
  }
  if (first === SUBCOMMAND_ROTATE) {
    return parsePermaRotateArgs(args.slice(ONE));
  }

  return parseWorkspaceArgs(COMMAND_PERMA, args);
}

export function parseCliArgs(argv: readonly string[]): ParsedCliCommand {
  if (argv.length === ZERO) {
    return { kind: "menu" };
  }

  const first = argv[ZERO];
  if (first === undefined) {
    return { kind: "menu" };
  }

  if (
    first === FLAG_HELP_LONG ||
    first === FLAG_HELP_SHORT ||
    first === COMMAND_HELP
  ) {
    return { kind: "help" };
  }

  if (first === FLAG_VERSION_LONG || first === FLAG_VERSION_SHORT) {
    return { kind: "version" };
  }

  if (first === COMMAND_INIT) {
    return parseInitArgs(argv.slice(ONE));
  }

  if (first === COMMAND_PERMA) {
    return parsePermaArgs(argv.slice(ONE));
  }

  if (first === COMMAND_SETUP) {
    return parseSetupArgs(argv.slice(ONE));
  }

  if (first === COMMAND_TEMP) {
    return parseWorkspaceArgs(COMMAND_TEMP, argv.slice(ONE));
  }

  if (first === COMMAND_SERVE) {
    return parseServeArgs(argv.slice(ONE));
  }

  if (first === COMMAND_URL) {
    return parseUrlArgs(argv.slice(ONE));
  }

  if (first.startsWith(FLAG_PREFIX)) {
    throw new CliUsageError(
      `Unknown option: ${first}. Run "dirpeek --help" for usage.`,
    );
  }

  throw new CliUsageError(
    `Unknown command "${first}". To share a folder, run "dirpeek temp [directory]" (one-time link), "dirpeek perma [directory]" (permanent Cloudflare relay), or "dirpeek serve [directory]" (loopback HTTP).`,
  );
}
