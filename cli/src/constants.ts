export const ZERO = 0;
export const ONE = 1;
export const PREVIEW_HALF_DIVISOR = 2;
export const FIRST_LINE_NUMBER = 1;
export const LINE_NUMBER_SEPARATOR = ": ";
export const QUERY_CONTROL_CHAR_PATTERN = /[\p{Cc}\u2028\u2029]/u;
export const MIN_TREE_DEPTH = 0;
export const MIN_TREE_ENTRIES = 1;
export const MIN_SEARCH_CONTEXT_LINES = 0;
export const MIN_SEARCH_HITS = 1;
export const MIN_READ_BATCH_ITEMS = 1;
export const MIN_GIT_DIFF_BYTES = 1;
export const MIN_OUTLINE_FILES = 1;

export const NULL_BYTE_CODE = 0;
export const CONTROL_CHAR_BEL = 7;
export const CONTROL_CHAR_BS = 8;
export const CONTROL_CHAR_TAB = 9;
export const CONTROL_CHAR_LF = 10;
export const CONTROL_CHAR_FF = 12;
export const CONTROL_CHAR_CR = 13;
export const CONTROL_CHAR_SPACE = 32;
export const CONTROL_CHAR_DEL = 127;
export const MAX_SUSPICIOUS_CONTROL_RATIO = 0.3;

export const UTF8_DECODER_LABEL = "utf-8";
export const UTF16_HIGH_SURROGATE_MIN = 0xd800;
export const UTF16_HIGH_SURROGATE_MAX = 0xdbff;
export const UTF16_LOW_SURROGATE_MIN = 0xdc00;
export const UTF16_LOW_SURROGATE_MAX = 0xdfff;

export const GIT_DIFF_MAX_BUFFER_BYTES = 10485760;
export const GIT_ENV_OPTIONAL_LOCKS = "GIT_OPTIONAL_LOCKS";
export const GIT_ENV_TERMINAL_PROMPT = "GIT_TERMINAL_PROMPT";
export const GIT_ENV_DISABLED_VALUE = "0";
export const GIT_FLAG_NO_OPTIONAL_LOCKS = "--no-optional-locks";
export const GIT_FLAG_LITERAL_PATHSPECS = "--literal-pathspecs";
export const GIT_LITERAL_PATHSPEC_PREFIX = ":(literal)";
export const GIT_FLAG_CONFIG = "-c";
export const GIT_CONFIG_DISABLE_FSMONITOR = "core.fsmonitor=false";
export const GIT_CONFIG_DISABLE_MNEMONIC_PREFIX = "diff.mnemonicPrefix=false";
export const GIT_CONFIG_DISABLE_NO_PREFIX = "diff.noprefix=false";
export const GIT_FLAG_SRC_PREFIX_A = "--src-prefix=a/";
export const GIT_FLAG_DST_PREFIX_B = "--dst-prefix=b/";
export const GIT_DIFF_SRC_PREFIX = "a/";
export const GIT_DIFF_DST_PREFIX = "b/";
export const GIT_DIFF_HUNK_HEADER_PREFIX = "@@ ";
export const GIT_DIFF_NEW_FILE_MODE_LINE = "new file mode 100644";
export const GIT_DIFF_NEW_FILE_HUNK_PREFIX = "@@ -0,0 +1,";
export const GIT_DIFF_HUNK_SUFFIX = " @@";
export const GIT_DIFF_ADDED_LINE_PREFIX = "+";
export const GIT_DIFF_NO_NEWLINE_LINE = "\\ No newline at end of file";
export const GIT_DIFF_OLD_FILE_PREFIX = "--- ";
export const GIT_DIFF_NEW_FILE_PREFIX = "+++ ";
export const GIT_DIFF_DEV_NULL_PATH = "/dev/null";
export const GIT_DIFF_RENAME_FROM_PREFIX = "rename from ";
export const GIT_DIFF_RENAME_TO_PREFIX = "rename to ";
export const GIT_DIFF_COPY_FROM_PREFIX = "copy from ";
export const GIT_DIFF_COPY_TO_PREFIX = "copy to ";
export const GIT_DIFF_BINARY_PATCH_LINE = "GIT binary patch";
export const GIT_DIFF_BINARY_FILES_PREFIX = "Binary files ";
export const GIT_DIFF_SPACE_SEPARATOR = " ";
export const GIT_DIFF_TAB_CHAR = "\t";
export const GIT_DIFF_QUOTE_CHAR = '"';
export const GIT_DIFF_ESCAPE_CHAR = "\\";
export const GIT_STATUS_CODE_LENGTH = 2;
export const GIT_STATUS_PREFIX_LENGTH = 3;
export const GIT_STATUS_RENAME_CODE = "R";
export const GIT_STATUS_COPY_CODE = "C";
export const GIT_LOG_FIELD_SEPARATOR = "\u001f";
export const GIT_LOG_FORMAT_ARG = "--format=%h%x1f%s";
export const GIT_NUMSTAT_BINARY_MARKER = "-";
export const GIT_NUMSTAT_TAB = "\t";
export const GIT_NUMSTAT_FIELD_COUNT = 3;
export const GIT_REF_OPTION_PREFIX = "-";
export const GIT_REF_CONTROL_CHAR_PATTERN = QUERY_CONTROL_CHAR_PATTERN;
export const GIT_VERIFY_COMMIT_ARGS = ["rev-parse", "--verify", "--end-of-options"] as const;
export const GIT_COMMIT_INFO_ARGS = [
  "show", "--no-patch", "--no-notes", "--no-show-signature", "--format=format:%h%x00%cI%x00%s",
] as const;
export const GIT_COMMIT_DIFF_ARGS = [
  "diff-tree", "--root", "--no-commit-id", "-r", "--diff-merges=first-parent",
] as const;
export const GIT_DIFF_COMMON_FLAGS = ["--relative", "--no-ext-diff", "--no-textconv", "--no-color"] as const;
export const GIT_DIFF_PATCH_FLAGS = ["--patch", GIT_FLAG_SRC_PREFIX_A, GIT_FLAG_DST_PREFIX_B] as const;
export const GIT_DIFF_NUMSTAT_FLAGS = ["--numstat", "-z"] as const;
export const GIT_FLAG_CACHED = "--cached";
export const GIT_PATH_SEPARATOR = "--";
export const MAX_COMMIT_SUBJECT_CHARS = 256;
export const GIT_COMMIT_SUFFIX = "^{commit}";
export const GIT_TRUE_OUTPUT = "true";
export const TREE_GIT_MAX_BUDGET_DIVISOR = 2;
export const DECIMAL_RADIX = 10;

export const UTF8_ENCODING = "utf8";
export const GIT_COMMAND = "git";
export const ROOT_RELATIVE_PATH = ".";
export const PARENT_SEGMENT = "..";
export const POSIX_SEPARATOR = "/";
export const CURRENT_DIR_PREFIX = "./";
export const PARENT_DIR_POSIX_PREFIX = "../";
export const NULL_CHAR = "\0";
export const TREE_INDENT_UNIT = "  ";
export const GITIGNORE_FILENAME = ".gitignore";
export const GITIGNORE_STAT_RACY_WINDOW_MS = 50;
export const NANOSECONDS_PER_MILLISECOND = 1_000_000n;
export const DIFF_GIT_HEADER_PREFIX = "diff --git ";
export const NEWLINE_CHAR = "\n";
export const CARRIAGE_RETURN_CHAR = "\r";

export const OCTAL_RADIX = 8;
export const HEX_RADIX = 16;
export const ESCAPE_HEX_SLICE_LENGTH = 2;
export const ESCAPE_OCTAL_SLICE_LENGTH = 3;
export const ESCAPE_UNICODE4_SLICE_LENGTH = 4;
export const ESCAPE_UNICODE8_SLICE_LENGTH = 8;
export const MIN_QUOTED_TOKEN_LENGTH = 2;

export const SEARCH_REGEX_TIMEOUT_MS = 2000;
export const SEARCH_REGEX_FLAGS_DEFAULT = "";
export const SEARCH_REGEX_FLAGS_IGNORE_CASE = "i";
export const ERROR_MESSAGE_INTERNAL_WORKSPACE_READ =
  "Internal workspace read error";
export const ERROR_MESSAGE_SEARCH_REGEX_TIMEOUT =
  "Regex search exceeded execution time limit";
export const ERROR_MESSAGE_SEARCH_REGEX_WORKER_FAILED =
  "Regex search execution failed";

export const BINARY_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".7z",
  ".a",
  ".aac",
  ".avi",
  ".bin",
  ".bmp",
  ".class",
  ".cur",
  ".dat",
  ".db",
  ".deb",
  ".dll",
  ".doc",
  ".docx",
  ".dylib",
  ".eot",
  ".exe",
  ".flac",
  ".gif",
  ".gz",
  ".icns",
  ".ico",
  ".iso",
  ".jar",
  ".jpeg",
  ".jpg",
  ".lib",
  ".lockb",
  ".m4a",
  ".mkv",
  ".mov",
  ".mp3",
  ".mp4",
  ".msi",
  ".o",
  ".obj",
  ".ogg",
  ".otf",
  ".pack",
  ".pdf",
  ".png",
  ".ppt",
  ".pptx",
  ".pyc",
  ".pyo",
  ".rar",
  ".rpm",
  ".so",
  ".sqlite",
  ".sqlite3",
  ".swf",
  ".tar",
  ".tgz",
  ".tif",
  ".tiff",
  ".ttf",
  ".wasm",
  ".wav",
  ".webm",
  ".webp",
  ".woff",
  ".woff2",
  ".xls",
  ".xlsx",
  ".xz",
  ".zip",
]);
