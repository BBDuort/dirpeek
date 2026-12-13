export const ZERO = 0;
export const ONE = 1;
export const FIRST_LINE_NUMBER = 1;
export const MIN_TREE_DEPTH = 0;
export const MIN_TREE_ENTRIES = 1;
export const MIN_SEARCH_CONTEXT_LINES = 0;
export const MIN_SEARCH_HITS = 1;
export const MIN_READ_BATCH_ITEMS = 1;
export const MIN_GIT_DIFF_BYTES = 1;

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

export const UTF8_MAX_TRAILING_CONTINUATION_BYTES = 3;
export const UTF8_CONTINUATION_MASK = 0xc0;
export const UTF8_CONTINUATION_VALUE = 0x80;
export const UTF8_ASCII_MAX = 0x7f;

export const GIT_DIFF_MAX_BUFFER_BYTES = 10485760;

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
