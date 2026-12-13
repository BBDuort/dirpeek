export const CLI_EXIT_OK = 0;
export const CLI_EXIT_ERROR = 1;
export const CLI_ARGV_START_INDEX = 2;
export const CLI_SECRET_RANDOM_BYTES = 32;
export const CLI_TEMP_FILE_RANDOM_BYTES = 6;
export const CLI_CONFIG_JSON_INDENT = 2;
export const CLI_TIMESTAMP_TIME_START = 11;
export const CLI_TIMESTAMP_TIME_END = 19;

export const HEX_ENCODING = "hex";

export const ENV_VAR_CONFIG = "DIRPEEK_CONFIG";
export const ENV_VAR_RELAY_URL = "DIRPEEK_RELAY_URL";
export const ENV_VAR_RELAY_DIR = "DIRPEEK_RELAY_DIR";
export const ENV_VAR_APPDATA = "APPDATA";
export const ENV_VAR_XDG_CONFIG_HOME = "XDG_CONFIG_HOME";

export const PLATFORM_WIN32 = "win32";
export const PLATFORM_DARWIN = "darwin";
export const PLATFORM_LINUX = "linux";

export const CONFIG_DIR_NAME = "dirpeek";
export const CONFIG_FILE_NAME = "config.json";
export const CONFIG_WIN32_APPDATA_DIR = "AppData";
export const CONFIG_WIN32_ROAMING_DIR = "Roaming";
export const CONFIG_DARWIN_LIBRARY_DIR = "Library";
export const CONFIG_DARWIN_APP_SUPPORT_DIR = "Application Support";
export const CONFIG_POSIX_DEFAULT_DIR = ".config";

export const CONFIG_DIR_MODE = 0o700;
export const CONFIG_FILE_MODE = 0o600;
export const TEMP_FILE_SUFFIX = ".tmp";
export const FILE_NOT_FOUND_CODE = "ENOENT";

export const MASKED_SECRET_DISPLAY = "****";
export const TERMINAL_CONTROL_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

export const COMMAND_INIT = "init";
export const COMMAND_PERMA = "perma";
export const COMMAND_SETUP = "setup";
export const COMMAND_TEMP = "temp";
export const COMMAND_URL = "url";
export const COMMAND_HELP = "help";
export const SUBCOMMAND_RESET = "reset";
export const FLAG_HELP_LONG = "--help";
export const FLAG_HELP_SHORT = "-h";
export const FLAG_VERSION_LONG = "--version";
export const FLAG_VERSION_SHORT = "-v";
export const FLAG_RELAY_URL = "--relay-url";
export const FLAG_RELAY_URL_PREFIX = "--relay-url=";
export const FLAG_SECRET = "--secret";
export const FLAG_SECRET_PREFIX = "--secret=";
export const FLAG_GENERATE_SECRET = "--generate-secret";
export const FLAG_COPY = "--copy";
export const FLAG_REVEAL = "--reveal";
export const FLAG_YES_LONG = "--yes";
export const FLAG_YES_SHORT = "-y";
export const FLAG_PREFIX = "-";

export const HOTKEY_COPY_LOWER = "c";
export const HOTKEY_COPY_UPPER = "C";
export const HOTKEY_REVEAL_LOWER = "r";
export const HOTKEY_REVEAL_UPPER = "R";
export const HOTKEY_CTRL_C = "\u0003";
export const ANSI_ESCAPE_CHAR = "\u001b";

export const PERMA_SETUP_CHOICE_CREATE = "1";
export const PERMA_SETUP_CHOICE_EXISTING = "2";
export const CONFIRM_YES_SHORT = "y";
export const CONFIRM_YES_LONG = "yes";

export const SIGNAL_SIGINT: NodeJS.Signals = "SIGINT";
export const SIGNAL_SIGTERM: NodeJS.Signals = "SIGTERM";

export const AUDIT_STATUS_OK_LABEL = "OK ";
export const AUDIT_STATUS_ERR_LABEL = "ERR";
export const AUDIT_NOTIFY_TAG = "(notify)";
export const AUDIT_BYTE_UNIT = "B";
export const AUDIT_MS_UNIT = "ms";
export const AUDIT_SEPARATOR = "  ";
export const AUDIT_PART_SPACE = " ";

export const STATUS_LABEL_CONNECTED = "CONNECTED";
export const STATUS_LABEL_DISCONNECTED = "DISCONNECTED";
export const STATUS_LABEL_RECONNECT = "RECONNECT";
export const STATUS_LABEL_REPLACED = "REPLACED";
export const STATUS_LABEL_UNLATCH = "UNLATCH";
export const STATUS_LABEL_COPY = "COPY";
export const STATUS_LABEL_REVEAL = "REVEAL";
export const STATUS_LABEL_ERROR = "ERROR";

export const PROMPT_RELAY_URL =
  "Relay URL (e.g. https://dirpeek-relay.<subdomain>.workers.dev): ";
export const PROMPT_SECRET =
  "DIRPEEK_SECRET (paste existing secret, or press Enter to generate a new 32-byte secret): ";
export const PROMPT_EXISTING_SECRET = "Existing DIRPEEK_SECRET: ";
export const PROMPT_PERMA_SETUP_CHOICE = "Enter choice [1-2] (default 1): ";
export const PROMPT_PERMA_RESET_CONFIRM =
  "Delete remote Cloudflare Worker \"dirpeek-relay\" and remove local config.json? [y/N]: ";

export const ERROR_MESSAGE_MISSING_CONFIG =
  "No dirpeek configuration found. Run \"dirpeek perma\" or \"dirpeek init\", or set DIRPEEK_RELAY_URL and DIRPEEK_SECRET.";
export const ERROR_MESSAGE_INVALID_CONFIG_JSON =
  "Configuration file contains invalid JSON. Re-run \"dirpeek init\".";
export const ERROR_MESSAGE_INVALID_CONFIG_SCHEMA =
  "Configuration file must contain string relayUrl and secret fields. Re-run \"dirpeek init\".";
export const ERROR_MESSAGE_MISSING_RELAY_URL =
  "Relay URL is not configured. Run \"dirpeek init\" or set DIRPEEK_RELAY_URL.";
export const ERROR_MESSAGE_MISSING_SECRET =
  "Relay secret is not configured. Run \"dirpeek init\" or set DIRPEEK_SECRET.";
export const ERROR_MESSAGE_NON_INTERACTIVE_INIT_ARGS =
  "Non-interactive init requires --relay-url and either --secret or --generate-secret.";
export const ERROR_MESSAGE_PERMA_NON_INTERACTIVE_UNCONFIGURED =
  "Permanent relay is not configured and terminal is non-interactive. Run \"dirpeek init --relay-url <url> --secret <secret>\" (or --generate-secret), or set DIRPEEK_RELAY_URL and DIRPEEK_SECRET.";
export const ERROR_MESSAGE_PERMA_RESET_NON_INTERACTIVE =
  "\"dirpeek perma reset\" requires interactive confirmation. Pass --yes (or -y) to confirm non-interactively.";
export const ERROR_MESSAGE_CONFLICTING_SECRET_FLAGS =
  "Cannot combine --secret with --generate-secret.";
export const ERROR_MESSAGE_CONFLICTING_URL_FLAGS =
  "Cannot combine --copy with --reveal.";
export const ERROR_MESSAGE_EMPTY_RELAY_URL_INPUT =
  "Relay URL is required.";
export const ERROR_MESSAGE_EMPTY_SECRET_INPUT =
  "DIRPEEK_SECRET is required.";
export const ERROR_MESSAGE_CLIPBOARD_UNAVAILABLE =
  "Could not access a system clipboard utility. Run \"dirpeek url --reveal\" to display your sticky MCP URL.";
