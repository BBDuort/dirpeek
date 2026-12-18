import { MAX_WORKSPACE_NAME_LENGTH, validateWorkspaceName } from "@dirpeek/shared";
import { ONE, ZERO } from "../constants.js";
import { FLAG_NAME, FLAG_PREFIX } from "./constants.js";
import { CliUsageError } from "./errors.js";

export function isNameFlag(token: string): boolean {
  return token === FLAG_NAME || token.startsWith(`${FLAG_NAME}=`);
}

export function parseWorkspaceName(token: string, next?: string): string {
  const value = token === FLAG_NAME ? next : token.slice(FLAG_NAME.length + ONE);
  if (
    value === undefined || value.length === ZERO ||
    (token === FLAG_NAME && value.startsWith(FLAG_PREFIX))
  ) {
    throw new CliUsageError(`Missing value for ${FLAG_NAME}`);
  }
  if (!validateWorkspaceName(value)) {
    throw new CliUsageError(
      `Invalid ${FLAG_NAME}. Use ${ONE} to ${MAX_WORKSPACE_NAME_LENGTH} ASCII letters, digits, dots, underscores or hyphens.`,
    );
  }
  return value;
}
