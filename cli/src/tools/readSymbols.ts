import {
  MAX_SYMBOL_HINTS,
  MAX_SYMBOL_QUERY_LENGTH,
  type OutlineSymbol,
  type ReadLinesItemInput,
} from "@dirpeek/shared";
import { ONE, QUERY_CONTROL_CHAR_PATTERN, ZERO } from "../constants.js";
import { InvalidParamsError, ToolExecutionError } from "../errors.js";
import { CHAR_COLON, CHAR_DOT, DOUBLE_COLON, OUTLINE_LINE_PREFIX } from "./outline/constants.js";
import { extractOutlineSymbols } from "./outline/index.js";
import { detectOutlineLanguage } from "./outline/language.js";

const QUALIFIERS = [CHAR_DOT, DOUBLE_COLON, CHAR_COLON];

export function validateSymbolSelector({ symbol, startLine, endLine }: ReadLinesItemInput): void {
  if (symbol === undefined) {
    return;
  }
  if (startLine !== undefined || endLine !== undefined) {
    throw new InvalidParamsError("Cannot combine symbol with startLine or endLine");
  }
  if (typeof symbol !== "string" || !symbol.trim() || QUERY_CONTROL_CHAR_PATTERN.test(symbol)) {
    throw new InvalidParamsError("symbol must be a non-blank string without control characters");
  }
  if (symbol.length > MAX_SYMBOL_QUERY_LENGTH) {
    throw new InvalidParamsError(`symbol exceeds maximum length of ${MAX_SYMBOL_QUERY_LENGTH} characters`);
  }
}

export function readFileSymbols(path: string, content: string): readonly OutlineSymbol[] {
  const language = detectOutlineLanguage(path);
  if (language === null) {
    throw new ToolExecutionError("Unsupported language for symbol lookup. Use startLine and endLine.");
  }
  return extractOutlineSymbols(content, language);
}

function qualifiedName({ parent, name }: OutlineSymbol): string {
  return parent ? `${parent}${CHAR_DOT}${name}` : name;
}

function symbolHints(symbols: readonly OutlineSymbol[], includeRanges: boolean): string {
  const hints = symbols.slice(ZERO, MAX_SYMBOL_HINTS).map((symbol) => {
    const name = qualifiedName(symbol).slice(ZERO, MAX_SYMBOL_QUERY_LENGTH);
    return includeRanges
      ? `${name} ${OUTLINE_LINE_PREFIX}${symbol.line}-${symbol.endLine ?? symbol.line}`
      : name;
  });
  if (symbols.length > MAX_SYMBOL_HINTS) {
    hints.push(`… (+${symbols.length - MAX_SYMBOL_HINTS} more)`);
  }
  return hints.join(", ") || "none";
}

export function resolveReadSymbol(symbols: readonly OutlineSymbol[], query: string): OutlineSymbol {
  const matches = symbols.filter(({ name, parent }) =>
    name === query || (parent && QUALIFIERS.some((separator) => `${parent}${separator}${name}` === query)),
  );
  const isQualified = QUALIFIERS.some((separator) => query.includes(separator));
  const narrowed = !isQualified && matches.length > ONE
    ? matches.filter((symbol) => !(symbol.kind === "method" && symbol.parent === symbol.name))
    : matches;
  const resolved = narrowed.length === ONE ? narrowed : matches;
  const [match] = resolved;
  if (!match) {
    throw new ToolExecutionError(
      `Symbol "${query}" not found. Available symbols: ${symbolHints(symbols, false)}. Use outline or startLine and endLine.`,
    );
  }
  if (resolved.length > ONE) {
    throw new ToolExecutionError(
      `Ambiguous symbol "${query}". Use a qualified name or startLine and endLine: ${symbolHints(resolved, true)}.`,
    );
  }
  return match;
}
