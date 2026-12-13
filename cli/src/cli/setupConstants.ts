export const RELAY_DIR_NAME = "relay";
export const RELAY_WORKER_NAME = "dirpeek-relay";
export const ENV_VAR_CLOUDFLARE_ACCOUNT_ID = "CLOUDFLARE_ACCOUNT_ID";
export const WRANGLER_CONFIG_FILE_NAME = "wrangler.toml";
export const PACKAGE_JSON_FILE_NAME = "package.json";
export const WRANGLER_PACKAGE_JSON_SPECIFIER = "wrangler/package.json";
export const WRANGLER_BIN_KEY = "wrangler";

export const STDIO_PIPE = "pipe" as const;
export const STDIO_INHERIT = "inherit" as const;
export const STDIO_IGNORE = "ignore" as const;

export const WRANGLER_SUBCOMMAND_WHOAMI = "whoami";
export const WRANGLER_SUBCOMMAND_LOGIN = "login";
export const WRANGLER_SUBCOMMAND_DEPLOY = "deploy";
export const WRANGLER_SUBCOMMAND_DELETE = "delete";
export const WRANGLER_SUBCOMMAND_SECRET = "secret";
export const WRANGLER_SUBCOMMAND_PUT = "put";
export const WRANGLER_FLAG_NAME = "--name";
export const WRANGLER_FLAG_FORCE = "--force";

export const ANSI_CSI_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
export const ANSI_OSC_PATTERN = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
export const WORKERS_DEV_URL_PATTERN =
  /https:\/\/[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.workers\.dev(?:[/?#][^\s"'<>)\]]*)?/gi;
export const URL_TRAILING_PUNCTUATION_PATTERN = /[.,;:\])]+$/;
export const WORKERS_DEV_HOST_SUFFIX = ".workers.dev";
export const WORKERS_DEV_DOMAIN_LABEL = "workers";
export const WORKERS_DEV_TLD_LABEL = "dev";
export const WORKERS_DEV_MANAGED_LABEL_COUNT = 4;
export const WORKERS_DEV_WORKER_LABEL_INDEX = 0;
export const WORKERS_DEV_SUBDOMAIN_LABEL_INDEX = 1;
export const WORKERS_DEV_DOMAIN_LABEL_INDEX = 2;
export const WORKERS_DEV_TLD_LABEL_INDEX = 3;
export const HOSTNAME_LABEL_SEPARATOR = ".";
export const SINGLE_ACCOUNT_COUNT = 1;
export const HTTPS_PROTOCOL = "https:";
export const VALID_WORKER_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/i;
export const CLOUDFLARE_ACCOUNT_ID_EXACT_PATTERN = /^[0-9a-f]{32}$/i;
export const WRANGLER_WHOAMI_TABLE_COLUMN_SPLIT_PATTERN = /[│|]/;
export const WRANGLER_WHOAMI_ACCOUNT_ID_LINE_PATTERN =
  /\baccount\s+id\s*[:=]\s*([0-9a-f]{32})\b/gi;
export const WRANGLER_NOT_AUTHENTICATED_PATTERN =
  /you are not authenticated|not logged in|please run `wrangler login`/i;
export const WRANGLER_WORKER_NOT_FOUND_PATTERN =
  /workers\.api\.error\.script_not_found|(?:"code"\s*:\s*10007\b|\b(?:code\s*[:=]\s*|error\s+)10007\b)|\b(?:worker|script)\b[^\r\n]*(?:\bnot found\b|\bdoes not exist\b)|\b(?:could not find|no)\s+(?:a\s+|the\s+)?(?:worker|script)\b/i;

export const HTTP_METHOD_GET = "GET";
export const HEALTH_OK_FIELD = "ok";
export const SETUP_HEALTH_CHECK_TIMEOUT_MS = 5000;
export const SETUP_HEALTH_CHECK_MAX_ATTEMPTS = 4;
export const SETUP_HEALTH_CHECK_RETRY_DELAY_MS = 1500;

export const CLIPBOARD_TIMEOUT_MS = 3000;
export const CLIPBOARD_CMD_WIN32 = "clip.exe";
export const CLIPBOARD_CMD_DARWIN = "pbcopy";
export const CLIPBOARD_CMD_WL_COPY = "wl-copy";
export const CLIPBOARD_CMD_XCLIP = "xclip";
export const CLIPBOARD_ARGS_XCLIP: readonly string[] = [
  "-selection",
  "clipboard",
];
export const CLIPBOARD_CMD_XSEL = "xsel";
export const CLIPBOARD_ARGS_XSEL: readonly string[] = [
  "--clipboard",
  "--input",
];

export const SETUP_STEP_AUTH = 1;
export const SETUP_STEP_DEPLOY = 2;
export const SETUP_STEP_SECRET = 3;
export const SETUP_STEP_HEALTH = 4;
export const SETUP_STEP_PERSIST = 5;
export const SETUP_TOTAL_STEPS = 5;

export const ERROR_MESSAGE_NON_INTERACTIVE_SETUP =
  "Cloudflare relay setup via \"dirpeek perma\" requires an interactive terminal for Cloudflare sign-in. For non-interactive setup, run \"dirpeek init --relay-url <url> --secret <secret>\" (or --generate-secret).";
export const ERROR_MESSAGE_RELAY_DIR_NOT_FOUND =
  "Could not locate the bundled dirpeek relay directory (missing wrangler.toml). Set DIRPEEK_RELAY_DIR to your relay directory or reinstall dirpeek.";
export const ERROR_MESSAGE_WRANGLER_UNAVAILABLE =
  "Cloudflare Wrangler is not installed or could not be resolved. Run \"npm install\" in the dirpeek workspace (or install wrangler) and retry \"dirpeek perma\".";
export const ERROR_MESSAGE_CLOUDFLARE_LOGIN_FAILED =
  "Cloudflare login failed or was cancelled. Re-run \"dirpeek perma\" when ready to sign in.";
export const ERROR_MESSAGE_CLOUDFLARE_RESET_LOGIN_FAILED =
  "Cloudflare login failed or was cancelled. Re-run \"dirpeek perma reset\" when ready to sign in.";
export const ERROR_MESSAGE_RESET_UNAUTHENTICATED_NON_INTERACTIVE =
  "Cloudflare Wrangler is not authenticated and terminal is non-interactive. Authenticate with Cloudflare first (e.g. run \"npx wrangler login\" or set CLOUDFLARE_API_TOKEN) and retry \"dirpeek perma reset --yes\".";
export const ERROR_MESSAGE_CLOUDFLARE_UPDATE_LOGIN_FAILED =
  "Cloudflare login failed or was cancelled. Re-run \"dirpeek perma update\" when ready to sign in.";
export const ERROR_MESSAGE_UPDATE_UNAUTHENTICATED_NON_INTERACTIVE =
  "Cloudflare Wrangler is not authenticated and terminal is non-interactive. Authenticate with Cloudflare first (e.g. run \"npx wrangler login\" or set CLOUDFLARE_API_TOKEN) and retry \"dirpeek perma update\".";
export const ERROR_MESSAGE_CLOUDFLARE_ROTATE_LOGIN_FAILED =
  "Cloudflare login failed or was cancelled. Re-run \"dirpeek perma rotate\" when ready to sign in.";
export const ERROR_MESSAGE_ROTATE_UNAUTHENTICATED_NON_INTERACTIVE =
  "Cloudflare Wrangler is not authenticated and terminal is non-interactive. Authenticate with Cloudflare first (e.g. run \"npx wrangler login\" or set CLOUDFLARE_API_TOKEN) and retry \"dirpeek perma rotate --yes\".";
export const ERROR_MESSAGE_RELAY_DEPLOY_FAILED =
  "Failed to deploy the dirpeek relay to Cloudflare Workers. Review the Wrangler output above and retry \"dirpeek perma\".";
export const ERROR_MESSAGE_RELAY_UPDATE_FAILED =
  "Failed to update the dirpeek relay on Cloudflare Workers. Review the Wrangler output above and retry \"dirpeek perma update\".";
export const ERROR_MESSAGE_RELAY_DELETE_FAILED =
  "Failed to delete the remote Cloudflare Worker \"dirpeek-relay\".";
export const ERROR_MESSAGE_DEPLOY_URL_NOT_FOUND =
  "Wrangler deploy completed, but no https://*.workers.dev URL was found in its output.";
export const ERROR_MESSAGE_SECRET_UPLOAD_FAILED =
  "Failed to upload DIRPEEK_SECRET to your Cloudflare Worker.";
