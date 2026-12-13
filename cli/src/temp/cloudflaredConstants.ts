export const ENV_VAR_CLOUDFLARED_PATH = "DIRPEEK_CLOUDFLARED_PATH";

export const CLOUDFLARED_BIN_DIR_NAME = "bin";
export const CLOUDFLARED_BINARY_NAME_POSIX = "cloudflared";
export const CLOUDFLARED_BINARY_NAME_WIN32 = "cloudflared.exe";
export const CLOUDFLARED_EXECUTABLE_MODE = 0o755;
export const CLOUDFLARED_EXTRACT_DIR_PREFIX = ".cloudflared-extract-";
export const CLOUDFLARED_ARCHIVE_TEMP_SUFFIX = ".tgz.tmp";

export const ARCH_X64 = "x64";
export const ARCH_IA32 = "ia32";
export const ARCH_ARM64 = "arm64";

export const CLOUDFLARED_RELEASE_BASE_URL =
  "https://github.com/cloudflare/cloudflared/releases/latest/download";
export const CLOUDFLARED_MANUAL_INSTALL_URL =
  "https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/";

export const CLOUDFLARED_ASSET_WIN32_X64 = "cloudflared-windows-amd64.exe";
export const CLOUDFLARED_ASSET_WIN32_IA32 = "cloudflared-windows-386.exe";
export const CLOUDFLARED_ASSET_LINUX_X64 = "cloudflared-linux-amd64";
export const CLOUDFLARED_ASSET_LINUX_ARM64 = "cloudflared-linux-arm64";
export const CLOUDFLARED_ASSET_DARWIN_ARM64 = "cloudflared-darwin-arm64.tgz";
export const CLOUDFLARED_ASSET_DARWIN_X64 = "cloudflared-darwin-amd64.tgz";

export const CLOUDFLARED_DOWNLOAD_TIMEOUT_MS = 180000;
export const CLOUDFLARED_MAX_BINARY_BYTES = 134217728;
export const CLOUDFLARED_PROBE_TIMEOUT_MS = 5000;
export const CLOUDFLARED_EXTRACT_TIMEOUT_MS = 15000;
export const CLOUDFLARED_STARTUP_TIMEOUT_MS = 30000;
export const CLOUDFLARED_SHUTDOWN_TIMEOUT_MS = 5000;

export const CLOUDFLARED_VERSION_FLAG = "--version";
export const CLOUDFLARED_SUBCOMMAND_TUNNEL = "tunnel";
export const CLOUDFLARED_FLAG_URL = "--url";
export const CLOUDFLARED_FLAG_NO_AUTOUPDATE = "--no-autoupdate";

export const TAR_COMMAND = "tar";
export const TAR_FLAG_EXTRACT_GZIP_FILE = "-xzf";
export const TAR_FLAG_DIRECTORY = "-C";

export const SIGNAL_SIGKILL: NodeJS.Signals = "SIGKILL";
export const FETCH_REDIRECT_FOLLOW = "follow" as const;

export const TRYCLOUDFLARE_HOST_SUFFIX = ".trycloudflare.com";
export const TRYCLOUDFLARE_URL_PATTERN =
  /https:\/\/[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.trycloudflare\.com(?:[/?#][^\s"'<>)\]]*)?/gi;
export const TRYCLOUDFLARE_RESERVED_HOSTS: ReadonlySet<string> = new Set([
  "api.trycloudflare.com",
]);

export const CLOUDFLARED_MAX_LOG_BUFFER_CHARS = 16384;
export const CLOUDFLARED_OUTPUT_TAIL_MAX_CHARS = 500;

export const TEMP_SESSION_TOKEN_PLACEHOLDER = "<SESSION_TOKEN>";

export const ERROR_MESSAGE_CLOUDFLARED_EMPTY_DOWNLOAD =
  "Downloaded cloudflared binary was empty.";
export const ERROR_MESSAGE_CLOUDFLARED_DOWNLOAD_TOO_LARGE =
  "Downloaded cloudflared binary exceeded maximum expected size.";
export const ERROR_MESSAGE_CLOUDFLARED_INVALID_LOCAL_URL =
  "Quick Tunnel target must be a loopback http://127.0.0.1:<port> base URL without path or query parameters.";
export const ERROR_MESSAGE_CLOUDFLARED_EXTRACT_FAILED =
  "Failed to extract cloudflared archive.";
export const ERROR_MESSAGE_CLOUDFLARED_STARTUP_TIMEOUT =
  "Timed out waiting for Cloudflare Quick Tunnel URL.";
export const ERROR_MESSAGE_CLOUDFLARED_EARLY_EXIT =
  "cloudflared exited before a Quick Tunnel URL was assigned.";
export const ERROR_MESSAGE_CLOUDFLARED_UPDATE_WITH_ENV_OVERRIDE =
  "Cannot run \"dirpeek setup --update\" while DIRPEEK_CLOUDFLARED_PATH is set. \"--update\" only manages dirpeek's private binary; unset DIRPEEK_CLOUDFLARED_PATH first or update your custom binary manually.";
