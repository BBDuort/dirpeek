import { DEFAULT_WORKSPACE_NAME, MAX_WORKSPACE_NAME_LENGTH } from "./constants.js";

export const WORKSPACE_NAME_PATTERN = "^[A-Za-z0-9._-]+$";
const workspaceNameRegex = new RegExp(WORKSPACE_NAME_PATTERN);
const WORKSPACE_NAME_PARTS = /[A-Za-z0-9._-]+/g;
const START_OF_NAME = 0;

export function normalizeWorkspaceLookupKey(name: string): string {
  return name.trim().toLowerCase();
}

export function validateWorkspaceName(raw: unknown): raw is string {
  return (
    typeof raw === "string" &&
    raw.length <= MAX_WORKSPACE_NAME_LENGTH &&
    workspaceNameRegex.test(raw)
  );
}

export function sanitizeWorkspaceName(raw: string): string {
  const parts = raw.match(WORKSPACE_NAME_PARTS);
  return parts?.join("-").slice(START_OF_NAME, MAX_WORKSPACE_NAME_LENGTH)
    ?? DEFAULT_WORKSPACE_NAME;
}
