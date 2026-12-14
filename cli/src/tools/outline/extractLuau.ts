import type { OutlineSymbol } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, ONE, ZERO } from "../../constants.js";
import {
  CHAR_AMPERSAND,
  CHAR_BACKSLASH,
  CHAR_CLOSE_BRACE,
  CHAR_CLOSE_PAREN,
  CHAR_COLON,
  CHAR_DASH,
  CHAR_DOT,
  CHAR_DOUBLE_QUOTE,
  CHAR_GREATER_THAN,
  CHAR_LESS_THAN,
  CHAR_OPEN_BRACE,
  CHAR_OPEN_PAREN,
  CHAR_PIPE,
  CHAR_QUESTION,
  CHAR_SEMICOLON,
  CHAR_SINGLE_QUOTE,
  CHAR_SPACE,
  LUAU_RETURN_ARROW,
  LUAU_TYPEOF_KEYWORD,
  LUAU_VARIADIC_TOKEN,
  MAX_HEADER_LOOKAHEAD_LINES,
  NOT_FOUND_INDEX,
} from "./constants.js";
import { normalizeSignature } from "./language.js";
import type { StrippedSource } from "./stripper.js";

const LUAU_FUNCTION_PATTERN =
  /^(?:local\s+)?function\s+([A-Za-z_]\w*(?:[.:][A-Za-z_]\w*)*)\s*(?:<[^>]*>)?\s*\(/;
const LUAU_TYPE_PATTERN = /^(?:export\s+)?type\s+([A-Za-z_]\w*)\b/;
const LUAU_IDENT_START_PATTERN = /[A-Za-z_]/;
const LUAU_IDENT_CHAR_PATTERN = /[A-Za-z0-9_]/;
const WHITESPACE_CHAR_PATTERN = /\s/;

function skipSpaces(text: string, startIndex: number): number {
  let cursor = startIndex;
  while (cursor < text.length && WHITESPACE_CHAR_PATTERN.test(text[cursor] ?? "")) {
    cursor += ONE;
  }
  return cursor;
}

function consumeQuotedString(text: string, startIndex: number): number {
  const quote = text[startIndex];
  let cursor = startIndex + ONE;
  while (cursor < text.length) {
    const ch = text[cursor];
    cursor += ONE;
    if (ch === CHAR_BACKSLASH && cursor < text.length) {
      cursor += ONE;
      continue;
    }
    if (ch === quote) {
      return cursor;
    }
  }
  return NOT_FOUND_INDEX;
}

function consumeBalancedLuauDelimited(
  text: string,
  startIndex: number,
  openChar: string,
  closeChar: string,
): number {
  if (text[startIndex] !== openChar) {
    return NOT_FOUND_INDEX;
  }
  let depth = ZERO;
  let cursor = startIndex;
  while (cursor < text.length) {
    const ch = text[cursor];
    if (ch === CHAR_DOUBLE_QUOTE || ch === CHAR_SINGLE_QUOTE) {
      const stringEnd = consumeQuotedString(text, cursor);
      if (stringEnd === NOT_FOUND_INDEX) {
        return NOT_FOUND_INDEX;
      }
      cursor = stringEnd;
      continue;
    }
    if (ch === openChar) {
      depth += ONE;
    } else if (ch === closeChar) {
      if (closeChar === CHAR_GREATER_THAN && cursor > ZERO && text[cursor - ONE] === CHAR_DASH) {
        cursor += ONE;
        continue;
      }
      depth -= ONE;
      if (depth === ZERO) {
        return cursor + ONE;
      }
    }
    cursor += ONE;
  }
  return NOT_FOUND_INDEX;
}

function consumeLuauTypeAtom(text: string, startIndex: number): number {
  const ch = text[startIndex];
  if (ch === undefined) {
    return NOT_FOUND_INDEX;
  }
  if (ch === CHAR_OPEN_PAREN) {
    return consumeBalancedLuauDelimited(text, startIndex, CHAR_OPEN_PAREN, CHAR_CLOSE_PAREN);
  }
  if (ch === CHAR_OPEN_BRACE) {
    return consumeBalancedLuauDelimited(text, startIndex, CHAR_OPEN_BRACE, CHAR_CLOSE_BRACE);
  }
  if (ch === CHAR_DOUBLE_QUOTE || ch === CHAR_SINGLE_QUOTE) {
    return consumeQuotedString(text, startIndex);
  }
  if (text.startsWith(LUAU_VARIADIC_TOKEN, startIndex)) {
    const innerStart = skipSpaces(text, startIndex + LUAU_VARIADIC_TOKEN.length);
    return consumeLuauTypeAtom(text, innerStart);
  }
  if (LUAU_IDENT_START_PATTERN.test(ch)) {
    let cursor = startIndex + ONE;
    while (cursor < text.length && LUAU_IDENT_CHAR_PATTERN.test(text[cursor] ?? "")) {
      cursor += ONE;
    }
    const baseIdentifier = text.slice(startIndex, cursor);
    while (
      text[cursor] === CHAR_DOT &&
      LUAU_IDENT_START_PATTERN.test(text[cursor + ONE] ?? "")
    ) {
      cursor += ONE;
      while (cursor < text.length && LUAU_IDENT_CHAR_PATTERN.test(text[cursor] ?? "")) {
        cursor += ONE;
      }
    }
    if (baseIdentifier === LUAU_TYPEOF_KEYWORD && text[cursor] === CHAR_OPEN_PAREN) {
      return consumeBalancedLuauDelimited(text, cursor, CHAR_OPEN_PAREN, CHAR_CLOSE_PAREN);
    }
    if (text.startsWith(LUAU_VARIADIC_TOKEN, cursor)) {
      return cursor + LUAU_VARIADIC_TOKEN.length;
    }
    if (text[cursor] === CHAR_LESS_THAN) {
      return consumeBalancedLuauDelimited(text, cursor, CHAR_LESS_THAN, CHAR_GREATER_THAN);
    }
    return cursor;
  }
  return NOT_FOUND_INDEX;
}

function measureLuauReturnTypeLength(trailingDisplay: string): number {
  let cursor = skipSpaces(trailingDisplay, ZERO);
  if (trailingDisplay[cursor] !== CHAR_COLON) {
    return ZERO;
  }
  cursor = skipSpaces(trailingDisplay, cursor + ONE);
  let lastValidEnd = ZERO;

  while (cursor < trailingDisplay.length) {
    const atomEnd = consumeLuauTypeAtom(trailingDisplay, cursor);
    if (atomEnd === NOT_FOUND_INDEX) {
      break;
    }
    cursor = atomEnd;
    if (trailingDisplay[cursor] === CHAR_QUESTION) {
      cursor += ONE;
    }
    lastValidEnd = cursor;

    const nextCursor = skipSpaces(trailingDisplay, cursor);
    if (trailingDisplay.startsWith(LUAU_RETURN_ARROW, nextCursor)) {
      cursor = skipSpaces(trailingDisplay, nextCursor + LUAU_RETURN_ARROW.length);
      continue;
    }
    if (
      trailingDisplay[nextCursor] === CHAR_PIPE ||
      trailingDisplay[nextCursor] === CHAR_AMPERSAND
    ) {
      cursor = skipSpaces(trailingDisplay, nextCursor + ONE);
      continue;
    }
    break;
  }

  return lastValidEnd;
}

function extractLuauFunctionSignature(
  codeLines: readonly string[],
  noCommentLines: readonly string[],
  startIndex: number,
): string {
  const displayParts: string[] = [];
  const maxIndex = Math.min(codeLines.length - ONE, startIndex + MAX_HEADER_LOOKAHEAD_LINES);
  let parenDepth = ZERO;
  let sawOpen = false;

  for (let lineIdx = startIndex; lineIdx <= maxIndex; lineIdx += ONE) {
    const codeLine = codeLines[lineIdx] ?? "";
    const displayLine = noCommentLines[lineIdx] ?? "";

    for (let charIdx = ZERO; charIdx < codeLine.length; charIdx += ONE) {
      const ch = codeLine[charIdx];
      if (ch === CHAR_OPEN_PAREN) {
        parenDepth += ONE;
        sawOpen = true;
      } else if (ch === CHAR_CLOSE_PAREN && sawOpen) {
        parenDepth -= ONE;
        if (parenDepth === ZERO) {
          const uptoClose = displayLine.slice(ZERO, charIdx + ONE);
          const trailingDisplay = displayLine.slice(charIdx + ONE);
          const returnTypeLength = measureLuauReturnTypeLength(trailingDisplay);
          if (returnTypeLength > ZERO) {
            const retPart = trailingDisplay.slice(ZERO, returnTypeLength);
            displayParts.push(`${uptoClose}${retPart}`);
          } else {
            displayParts.push(uptoClose);
          }
          return normalizeSignature(displayParts.join(CHAR_SPACE));
        }
      }
    }

    displayParts.push(displayLine);
  }

  return normalizeSignature(displayParts.join(CHAR_SPACE));
}

function extractLuauTypeSignature(
  codeLine: string,
  displayLine: string,
): string {
  const braceIdx = codeLine.indexOf(CHAR_OPEN_BRACE);
  const semiIdx = codeLine.indexOf(CHAR_SEMICOLON);
  let stopIdx = displayLine.length;
  if (braceIdx !== NOT_FOUND_INDEX && braceIdx < stopIdx) {
    stopIdx = braceIdx;
  }
  if (semiIdx !== NOT_FOUND_INDEX && semiIdx < stopIdx) {
    stopIdx = semiIdx;
  }
  return normalizeSignature(displayLine.slice(ZERO, stopIdx));
}

const BLOCK_TOKEN = /\b(?:function|if|do|repeat|end|until)\b/g;
const IF_EXPRESSION_PREFIX = /(?:[=(:,\[]|\breturn)\s*$/;

export function extractLuauSymbols(stripped: StrippedSource): OutlineSymbol[] {
  const { codeLines, noCommentLines } = stripped;
  const symbols: OutlineSymbol[] = [];
  const blocks: (OutlineSymbol | undefined)[] = [];

  for (let lineIdx = ZERO; lineIdx < codeLines.length; lineIdx += ONE) {
    const codeLine = codeLines[lineIdx] ?? "";
    const trimmedCode = codeLine.trim();
    const line = lineIdx + FIRST_LINE_NUMBER;
    const rawName = LUAU_FUNCTION_PATTERN.exec(trimmedCode)?.[ONE];
    let declaration: OutlineSymbol | undefined;
    if (rawName) {
      const separator = Math.max(rawName.lastIndexOf(CHAR_COLON), rawName.lastIndexOf(CHAR_DOT));
      declaration = {
        name: rawName.slice(separator + ONE),
        kind: rawName[separator] === CHAR_COLON ? "method" : "function",
        signature: extractLuauFunctionSignature(codeLines, noCommentLines, lineIdx),
        line,
        ...(separator !== NOT_FOUND_INDEX ? { parent: rawName.slice(ZERO, separator) } : {}),
      };
      symbols.push(declaration);
    } else {
      const typeName = LUAU_TYPE_PATTERN.exec(trimmedCode)?.[ONE];
      if (typeName) {
        symbols.push({
          name: typeName,
          kind: "type",
          signature: extractLuauTypeSignature(codeLine, noCommentLines[lineIdx] ?? ""),
          line,
        });
      }
    }

    for (const token of codeLine.matchAll(BLOCK_TOKEN)) {
      const keyword = token[ZERO];
      if (keyword === "function") {
        blocks.push(declaration);
        declaration = undefined;
      } else if (keyword === "end" || keyword === "until") {
        const closed = blocks.pop();
        if (closed) {
          closed.endLine = line;
        }
      } else if (keyword !== "if" || !IF_EXPRESSION_PREFIX.test(codeLine.slice(ZERO, token.index))) {
        blocks.push(undefined);
      }
    }
  }

  return symbols;
}
