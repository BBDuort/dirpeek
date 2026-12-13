import { POSIX_SEPARATOR, ZERO } from "../constants.js";
import { CliConfigError } from "./errors.js";
import {
  ENV_VAR_CLOUDFLARE_ACCOUNT_ID,
  HOSTNAME_LABEL_SEPARATOR,
  HTTPS_PROTOCOL,
  RELAY_WORKER_NAME,
  WORKERS_DEV_DOMAIN_LABEL,
  WORKERS_DEV_DOMAIN_LABEL_INDEX,
  WORKERS_DEV_MANAGED_LABEL_COUNT,
  WORKERS_DEV_SUBDOMAIN_LABEL_INDEX,
  WORKERS_DEV_TLD_LABEL,
  WORKERS_DEV_TLD_LABEL_INDEX,
  WORKERS_DEV_WORKER_LABEL_INDEX,
} from "./setupConstants.js";
import type { DirpeekConfig } from "./types.js";

export interface VerifyWranglerAccountMatchParams {
  readonly expectedAccountId?: string;
  readonly reportedAccountIds: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly actionLabel: string;
}

export function verifyManagedRelayTarget(
  config: Pick<DirpeekConfig, "relayUrl" | "workerName">,
  actionLabel: string,
): void {
  if (
    config.workerName !== undefined &&
    config.workerName.toLowerCase() !== RELAY_WORKER_NAME
  ) {
    throw new CliConfigError(
      `Refusing to run "dirpeek perma ${actionLabel}": configured workerName "${config.workerName}" does not match bundled Worker "${RELAY_WORKER_NAME}".`,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(config.relayUrl);
  } catch {
    throw new CliConfigError(
      `Refusing to run "dirpeek perma ${actionLabel}": configured relayUrl is not a valid managed Worker URL (expected https://${RELAY_WORKER_NAME}.<subdomain>.workers.dev).`,
    );
  }

  const normalizedPathname =
    parsed.pathname === POSIX_SEPARATOR ? "" : parsed.pathname;
  const hostLabels = parsed.hostname
    .toLowerCase()
    .split(HOSTNAME_LABEL_SEPARATOR);
  const workerLabel = hostLabels[WORKERS_DEV_WORKER_LABEL_INDEX];
  const subdomainLabel = hostLabels[WORKERS_DEV_SUBDOMAIN_LABEL_INDEX];
  const domainLabel = hostLabels[WORKERS_DEV_DOMAIN_LABEL_INDEX];
  const tldLabel = hostLabels[WORKERS_DEV_TLD_LABEL_INDEX];

  const isManagedWorkersDevTarget =
    parsed.protocol === HTTPS_PROTOCOL &&
    parsed.port.length === ZERO &&
    normalizedPathname.length === ZERO &&
    parsed.search.length === ZERO &&
    hostLabels.length === WORKERS_DEV_MANAGED_LABEL_COUNT &&
    workerLabel === RELAY_WORKER_NAME &&
    subdomainLabel !== undefined &&
    subdomainLabel.length > ZERO &&
    domainLabel === WORKERS_DEV_DOMAIN_LABEL &&
    tldLabel === WORKERS_DEV_TLD_LABEL;

  if (!isManagedWorkersDevTarget) {
    throw new CliConfigError(
      `Refusing to run "dirpeek perma ${actionLabel}": configured relayUrl "${parsed.origin}${normalizedPathname}" does not match a managed https://${RELAY_WORKER_NAME}.<subdomain>.workers.dev Worker. Manage custom relay deployments directly with Wrangler.`,
    );
  }
}

export function verifyWranglerAccountMatch(
  params: VerifyWranglerAccountMatchParams,
): void {
  if (params.expectedAccountId === undefined) {
    return;
  }

  const normalizedExpected = params.expectedAccountId.trim().toLowerCase();
  if (normalizedExpected.length === ZERO) {
    return;
  }

  const rawEnvAccount = params.env[ENV_VAR_CLOUDFLARE_ACCOUNT_ID];
  if (typeof rawEnvAccount === "string") {
    const normalizedEnvAccount = rawEnvAccount.trim().toLowerCase();
    if (
      normalizedEnvAccount.length > ZERO &&
      normalizedEnvAccount !== normalizedExpected
    ) {
      throw new CliConfigError(
        `Refusing to run "dirpeek perma ${params.actionLabel}": ${ENV_VAR_CLOUDFLARE_ACCOUNT_ID} (${normalizedEnvAccount}) does not match the Cloudflare account stored in config.json (${normalizedExpected}).`,
      );
    }
  }

  const normalizedReported = params.reportedAccountIds.map((id) =>
    id.trim().toLowerCase(),
  );
  if (!normalizedReported.includes(normalizedExpected)) {
    const reportedSummary =
      normalizedReported.length > ZERO
        ? normalizedReported.join(", ")
        : "none detected";
    throw new CliConfigError(
      `Refusing to run "dirpeek perma ${params.actionLabel}": authenticated Cloudflare account (${reportedSummary}) does not match the account stored in config.json (${normalizedExpected}). Sign in to the matching account with "npx wrangler login" before retrying.`,
    );
  }
}
