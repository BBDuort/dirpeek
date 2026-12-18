import { RELAY_SECRET_ENV_VAR, SERVER_NAME, SERVER_VERSION } from "@dirpeek/shared";
import { NEWLINE_CHAR } from "../constants.js";
import { ENV_VAR_CLOUDFLARED_PATH } from "../temp/cloudflaredConstants.js";
import { ENV_VAR_RELAY_DIR } from "./constants.js";
import { SERVE_MENU_LINE, SERVE_QUICK_START, SERVE_USAGE } from "./serveConstants.js";

export function formatVersionText(): string {
  return `${SERVER_NAME} v${SERVER_VERSION}`;
}

export function formatCommandMenuText(): string {
  return [
    `${formatVersionText()} - strictly read-only local-to-web folder bridge`,
    "",
    "Commands:",
    "  dirpeek temp [directory]       Share a folder with an instant one-time link (no account needed)",
    "  dirpeek perma [directory]      Share a folder on your permanent Cloudflare relay (guided first-run setup)",
    SERVE_MENU_LINE,
    "  dirpeek perma update           Update your deployed Cloudflare relay Worker in-place (keeps sticky URL)",
    "  dirpeek perma rotate [--yes]   Rotate DIRPEEK_SECRET in-place and revoke old MCP URLs",
    "  dirpeek perma reset [--yes]    Delete your remote Cloudflare relay Worker and local config.json",
    "  dirpeek setup [--update]       Prepare local config folder and install/update cloudflared",
    "  dirpeek url [--copy|--reveal]  Show, copy, or reveal your sticky MCP URL",
    "  dirpeek init [options]         Manually configure relay URL and DIRPEEK_SECRET",
    "  dirpeek --help | -h            Show detailed help and environment variables",
    "  dirpeek --version | -v         Show version",
    "",
    "Quick start:",
    "  dirpeek temp                   Instant read-only link for the current folder",
    "  dirpeek perma                  One sticky link for multiple folders",
    SERVE_QUICK_START,
  ].join(NEWLINE_CHAR);
}

export function formatHelpText(): string {
  return [
    `${formatVersionText()} - strictly read-only local-to-web folder bridge`,
    "",
    "Usage:",
    "  dirpeek                        Show the command menu",
    "  dirpeek temp [directory]       Share a folder with an instant one-time link (no account needed)",
    "  dirpeek perma [directory]      Latch a folder to your permanent Cloudflare relay (sets up on first run)",
    SERVE_MENU_LINE,
    "  dirpeek perma update           Redeploy the Cloudflare relay Worker in-place without changing your secret",
    "  dirpeek perma rotate [--yes]   Rotate DIRPEEK_SECRET in-place and copy your new sticky MCP URL",
    "  dirpeek perma reset [--yes]    Delete remote dirpeek-relay Worker and remove local config.json",
    "  dirpeek setup [--update]       Prepare local config directory and install/update cloudflared",
    "  dirpeek url [options]          Show, copy, or reveal your sticky MCP URL",
    "  dirpeek init [options]         Manually configure relay URL and DIRPEEK_SECRET",
    "  dirpeek --help | -h            Show this help message",
    "  dirpeek --version | -v         Show version",
    "",
    "  temp, perma and serve accept [--name <alias>] to override the folder name.",
    "  Run perma in separate terminals to share multiple folders on one URL.",
    SERVE_USAGE,
    "",
    "Environment overrides:",
    "  DIRPEEK_CONFIG                 Override path to config.json",
    "  DIRPEEK_RELAY_URL              Override configured relay URL",
    `  ${RELAY_SECRET_ENV_VAR}                 Override configured relay secret`,
    `  ${ENV_VAR_RELAY_DIR}              Override path to the relay directory for Cloudflare setup/reset`,
    `  ${ENV_VAR_CLOUDFLARED_PATH}       Override path to the cloudflared binary`,
  ].join(NEWLINE_CHAR);
}

export function formatPermaHelpText(): string {
  return [
    "Usage:",
    "  dirpeek perma [directory] [--name <alias>] [--help | -h]",
    "  dirpeek perma update [--help | -h]",
    "  dirpeek perma rotate [--yes | -y | --help | -h]",
    "  dirpeek perma reset [--yes | -y | --help | -h]",
    "",
    "Latches a folder (default: current directory) to your permanent private Cloudflare relay.",
    "On first run, guides you to create a free Cloudflare Workers relay or connect an existing one,",
    "then stays latched immediately.",
    "Run perma in separate terminals to share multiple folders on one URL.",
    "Call workspaces to list names, then pass workspace to select one.",
    "",
    "Subcommands:",
    "  update                      Update your deployed Cloudflare relay Worker in-place (keeps sticky URL)",
    "  rotate                      Rotate DIRPEEK_SECRET in-place and revoke old MCP URLs",
    "  reset                       Delete the remote dirpeek-relay Worker and remove local config.json",
    "",
    "Options:",
    "  --name <alias>              Override the folder name. Automatic duplicates get suffixes.",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatPermaUpdateHelpText(): string {
  return [
    "Usage:",
    "  dirpeek perma update [--help | -h]",
    "",
    "Redeploys your Cloudflare relay Worker (dirpeek-relay) in-place from the bundled relay code",
    "without touching DIRPEEK_SECRET or config.json, so your existing sticky MCP URL keeps working.",
    "",
    "Options:",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatPermaRotateHelpText(): string {
  return [
    "Usage:",
    "  dirpeek perma rotate [--yes | -y | --help | -h]",
    "",
    "Generates a new 256-bit DIRPEEK_SECRET, uploads it to your Cloudflare Worker in-place,",
    "updates local config.json, and copies the new sticky MCP URL to your clipboard.",
    "Old MCP URLs stop working immediately.",
    "",
    "Options:",
    "  --yes | -y                  Skip interactive confirmation prompt",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatPermaResetHelpText(): string {
  return [
    "Usage:",
    "  dirpeek perma reset [--yes | -y | --help | -h]",
    "",
    "Deletes your remote Cloudflare Worker (dirpeek-relay) via Wrangler and removes local config.json,",
    "while keeping your local cloudflared binary intact for \"dirpeek temp\".",
    "",
    "Options:",
    "  --yes | -y                  Skip interactive confirmation prompt",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatInitHelpText(): string {
  return [
    "Usage:",
    "  dirpeek init [--relay-url <url>] [--secret <secret> | --generate-secret]",
    "",
    "Options:",
    "  --relay-url <url>           Deployed Cloudflare relay URL (http(s):// or ws(s)://)",
    "  --secret <secret>           Existing DIRPEEK_SECRET matching your Cloudflare Worker",
    "  --generate-secret           Generate a new 32-byte random hex secret",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatSetupHelpText(): string {
  return [
    "Usage:",
    "  dirpeek setup [--update | --help | -h]",
    "",
    "Prepares your local dirpeek config directory and ensures cloudflared is ready",
    "inside dirpeek's private config folder (no cloud account required).",
    "",
    "Options:",
    "  --update                    Force re-download the latest official cloudflared binary",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatTempHelpText(): string {
  return [
    "Usage:",
    "  dirpeek temp [directory] [--name <alias>] [--reveal | --help | -h]",
    "",
    "Starts a strictly read-only local MCP server and opens a one-time",
    "trycloudflare.com Quick Tunnel for the chosen folder (default: current directory).",
    "",
    "Options:",
    "  --name <alias>              Override the folder name shown by workspaces",
    "  --reveal                    Print the full one-time MCP URL to stdout",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}

export function formatUrlHelpText(): string {
  return [
    "Usage:",
    "  dirpeek url [--copy | --reveal | --help | -h]",
    "",
    "Options:",
    "  (default)                   Show masked sticky MCP URL (safe for screen-sharing)",
    "  --copy                      Copy your real sticky MCP URL to the system clipboard",
    "  --reveal                    Print your real sticky MCP URL to stdout",
    "  --help | -h                 Show this help message",
  ].join(NEWLINE_CHAR);
}
