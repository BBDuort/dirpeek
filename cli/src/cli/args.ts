import { ONE, ZERO } from "../constants.js";
import {
  COMMAND_HELP,
  COMMAND_INIT,
  COMMAND_SETUP,
  COMMAND_URL,
  ERROR_MESSAGE_CONFLICTING_SECRET_FLAGS,
  ERROR_MESSAGE_CONFLICTING_URL_FLAGS,
  FLAG_COPY,
  FLAG_GENERATE_SECRET,
  FLAG_HELP_LONG,
  FLAG_HELP_SHORT,
  FLAG_PREFIX,
  FLAG_RELAY_URL,
  FLAG_RELAY_URL_PREFIX,
  FLAG_REVEAL,
  FLAG_SECRET,
  FLAG_SECRET_PREFIX,
  FLAG_VERSION_LONG,
  FLAG_VERSION_SHORT,
} from "./constants.js";
import { CliUsageError } from "./errors.js";
import type { ParsedCliCommand } from "./types.js";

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
  for (let index = ZERO; index < args.length; index += ONE) {
    const token = args[index];
    if (token === undefined) {
      continue;
    }

    if (token === FLAG_HELP_LONG || token === FLAG_HELP_SHORT) {
      return { kind: "setup_help" };
    }

    if (token.startsWith(FLAG_PREFIX)) {
      throw new CliUsageError(`Unknown option for setup: ${token}`);
    }

    throw new CliUsageError(`Unexpected argument for setup: ${token}`);
  }

  return { kind: "setup" };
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

export function parseCliArgs(argv: readonly string[]): ParsedCliCommand {
  if (argv.length === ZERO) {
    return { kind: "latch" };
  }

  const first = argv[ZERO];
  if (first === undefined) {
    return { kind: "latch" };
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

  if (first === COMMAND_SETUP) {
    return parseSetupArgs(argv.slice(ONE));
  }

  if (first === COMMAND_URL) {
    return parseUrlArgs(argv.slice(ONE));
  }

  if (first.startsWith(FLAG_PREFIX)) {
    throw new CliUsageError(`Unknown option: ${first}`);
  }

  if (argv.length > ONE) {
    const extra = argv[ONE] ?? "";
    throw new CliUsageError(`Unexpected argument: ${extra}`);
  }

  return {
    kind: "latch",
    directory: first,
  };
}
