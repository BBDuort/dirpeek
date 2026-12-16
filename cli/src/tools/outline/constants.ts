import type { OutlineLanguage } from "@dirpeek/shared";

export const TWO = 2;
export const THREE = 3;
export const NOT_FOUND_INDEX = -1;
export const MAX_OUTLINE_SIGNATURE_CHARS = 160;
export const MAX_OUTLINE_IMPORT_CHARS = 256;
export const MAX_MARKDOWN_INDENT = 3;
export const MAX_MARKDOWN_HEADING_LEVEL = 6;
export const MIN_MARKDOWN_FENCE_LENGTH = 3;
export const OUTLINE_HEADER_MARKER = "===";
export const OUTLINE_TRUNCATION_MARKER = " [truncated]";
export const OUTLINE_IMPORTS_PREFIX = "imports: ";
export const OUTLINE_IMPORT_SEPARATOR = ", ";
export const OUTLINE_LINE_PREFIX = "L";
export const MAX_HEADER_LOOKAHEAD_LINES = 6;
export const MAX_NESTED_HEADER_LINES = 128;
export const PYTHON_TAB_SPACES = 4;
export const RUST_CHAR_LITERAL_MAX_SPAN = 12;
export const SIGNATURE_ELLIPSIS = "...";

export const CHAR_SPACE = " ";
export const CHAR_TAB = "\t";
export const CHAR_SLASH = "/";
export const CHAR_ASTERISK = "*";
export const CHAR_BACKSLASH = "\\";
export const CHAR_DOUBLE_QUOTE = "\"";
export const CHAR_SINGLE_QUOTE = "'";
export const CHAR_BACKTICK = "`";
export const CHAR_HASH = "#";
export const CHAR_DASH = "-";
export const CHAR_EQUALS = "=";
export const CHAR_OPEN_BRACKET = "[";
export const CHAR_CLOSE_BRACKET = "]";
export const CHAR_OPEN_BRACE = "{";
export const CHAR_CLOSE_BRACE = "}";
export const CHAR_OPEN_PAREN = "(";
export const CHAR_CLOSE_PAREN = ")";
export const CHAR_COLON = ":";
export const CHAR_SEMICOLON = ";";
export const CHAR_DOT = ".";
export const CHAR_COMMA = ",";
export const CHAR_LESS_THAN = "<";
export const CHAR_GREATER_THAN = ">";
export const CHAR_QUESTION = "?";
export const CHAR_PIPE = "|";
export const CHAR_AMPERSAND = "&";
export const CHAR_PLUS = "+";
export const CHAR_PERCENT = "%";
export const CHAR_EXCLAMATION = "!";
export const CHAR_CARET = "^";
export const CHAR_TILDE = "~";
export const CHAR_AT = "@";
export const CHAR_DOLLAR = "$";
export const CHAR_RAW_PREFIX = "r";
export const CHAR_BYTE_PREFIX = "b";

export const ARROW_TOKEN = "=>";
export const LUAU_RETURN_ARROW = "->";
export const LUAU_VARIADIC_TOKEN = "...";
export const DOUBLE_COLON = "::";
export const LUA_COMMENT_PREFIX = "--";
export const TRIPLE_DOUBLE_QUOTE = "\"\"\"";
export const TRIPLE_SINGLE_QUOTE = "'''";
export const TS_ASYNC_KEYWORD = "async";
export const LUAU_TYPEOF_KEYWORD = "typeof";
export const KOTLIN_COMPANION_DEFAULT_NAME = "Companion";
export const JAVA_ANNOTATION_INTERFACE_KEYWORD = "interface";
export const CSHARP_VAR_KEYWORD = "var";

export const TS_DECLARATION_SUFFIXES: readonly string[] = [
  ".d.ts",
  ".d.mts",
  ".d.cts",
];

export const OUTLINE_EXTENSION_TO_LANGUAGE: ReadonlyMap<string, OutlineLanguage> =
  new Map<string, OutlineLanguage>([
    [".ts", "typescript"],
    [".tsx", "typescript"],
    [".mts", "typescript"],
    [".cts", "typescript"],
    [".js", "javascript"],
    [".jsx", "javascript"],
    [".mjs", "javascript"],
    [".cjs", "javascript"],
    [".py", "python"],
    [".rs", "rust"],
    [".luau", "luau"],
    [".lua", "luau"],
    [".go", "go"],
    [".c", "c"],
    [".h", "c"],
    [".cc", "cpp"],
    [".cpp", "cpp"],
    [".cxx", "cpp"],
    [".hpp", "cpp"],
    [".hh", "cpp"],
    [".kt", "kotlin"],
    [".kts", "kotlin"],
    [".java", "java"],
    [".cs", "csharp"],
    [".md", "markdown"],
    [".markdown", "markdown"],
  ]);

export const TS_JS_CONTROL_KEYWORDS: ReadonlySet<string> = new Set([
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "catch",
  "finally",
  "try",
  "return",
  "throw",
  "new",
  "super",
  "typeof",
  "await",
  "yield",
  "delete",
  "void",
  "in",
  "of",
  "instanceof",
  "with",
]);

export const CPP_CONTROL_KEYWORDS: ReadonlySet<string> = new Set([
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "return",
  "catch",
  "try",
  "throw",
  "sizeof",
  "alignof",
  "decltype",
  "static_assert",
  "delete",
  "new",
  "goto",
  "break",
  "continue",
  "typedef",
  "using",
  "namespace",
  "struct",
  "class",
  "enum",
  "union",
  "template",
  "typename",
]);

export const CPP_CLASS_VIRT_SPECIFIERS: ReadonlySet<string> = new Set([
  "final",
]);

export const JAVA_CONTROL_KEYWORDS: ReadonlySet<string> = new Set([
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "catch",
  "finally",
  "synchronized",
  "try",
  "return",
  "throw",
  "new",
  "assert",
  "super",
  "this",
  "yield",
  "when",
]);

export const CSHARP_CONTROL_KEYWORDS: ReadonlySet<string> = new Set([
  "if",
  "else",
  "for",
  "foreach",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "catch",
  "finally",
  "try",
  "lock",
  "using",
  "fixed",
  "checked",
  "unchecked",
  "return",
  "throw",
  "new",
  "where",
  "typeof",
  "nameof",
  "sizeof",
  "stackalloc",
  "await",
  "yield",
  "base",
  "this",
]);

export const REGEX_PRECEDING_KEYWORDS: ReadonlySet<string> = new Set([
  "return",
  "case",
  "throw",
  "delete",
  "void",
  "typeof",
  "in",
  "instanceof",
  "of",
  "new",
  "yield",
  "await",
  "do",
  "else",
  "export",
  "default",
]);

export const REGEX_PRECEDING_PUNCTUATION: ReadonlySet<string> = new Set([
  CHAR_OPEN_PAREN,
  CHAR_OPEN_BRACKET,
  CHAR_OPEN_BRACE,
  CHAR_CLOSE_BRACE,
  CHAR_COMMA,
  CHAR_SEMICOLON,
  CHAR_COLON,
  CHAR_QUESTION,
  CHAR_EQUALS,
  CHAR_EXCLAMATION,
  CHAR_AMPERSAND,
  CHAR_PIPE,
  CHAR_CARET,
  CHAR_TILDE,
  CHAR_PLUS,
  CHAR_DASH,
  CHAR_ASTERISK,
  CHAR_PERCENT,
  CHAR_LESS_THAN,
  CHAR_GREATER_THAN,
]);
