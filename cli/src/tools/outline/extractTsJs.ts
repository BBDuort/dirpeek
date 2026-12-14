import type { OutlineSymbol, OutlineSymbolKind } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, ONE, ZERO } from "../../constants.js";
import {
  ARROW_TOKEN,
  CHAR_CLOSE_BRACE,
  CHAR_CLOSE_BRACKET,
  CHAR_CLOSE_PAREN,
  CHAR_COLON,
  CHAR_EQUALS,
  CHAR_EXCLAMATION,
  CHAR_GREATER_THAN,
  CHAR_LESS_THAN,
  CHAR_OPEN_BRACE,
  CHAR_OPEN_BRACKET,
  CHAR_OPEN_PAREN,
  CHAR_SEMICOLON,
  NOT_FOUND_INDEX,
  TS_ASYNC_KEYWORD,
  TS_JS_CONTROL_KEYWORDS,
} from "./constants.js";
import {
  type ExtractedHeader,
  extractHeaderBeforeStop,
  normalizeSignature,
} from "./language.js";
import { BraceScopes } from "./braceScopes.js";
import type { StrippedSource } from "./stripper.js";

const FUNCTION_PATTERN =
  /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\b/;
const CLASS_PATTERN =
  /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)\b/;
const INTERFACE_PATTERN = /^(?:export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)\b/;
const TYPE_PATTERN = /^(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\b/;
const ENUM_PATTERN = /^(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)\b/;
const NAMESPACE_PATTERN =
  /^(?:export\s+)?(?:declare\s+)?namespace\s+([A-Za-z_$][\w$.]*)\b/;
const VAR_DECL_PATTERN = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\b/;
const DIRECT_ASSIGNED_FUNCTION_PATTERN = /^(?:async\s+)?function\b/;
const JS_IDENTIFIER_START_PATTERN = /[A-Za-z_$]/;
const JS_IDENTIFIER_CHAR_PATTERN = /[A-Za-z0-9_$]/;
const WHITESPACE_CHAR_PATTERN = /\s/;
const CLASS_METHOD_PATTERN =
  /^(?:(?:public|private|protected|static|readonly|override|abstract|async)\s+)*(?:(?:get|set)\s+)?\*?\s*(#?[A-Za-z_$][\w$]*)\s*(?:<|\()/;
const CLASS_FIELD_PATTERN =
  /^(?:(?:public|private|protected|static|readonly|override)\s+)*(#?[A-Za-z_$][\w$]*)\b/;

function skipWhitespace(text: string, startIndex: number): number {
  let cursor = startIndex;
  while (cursor < text.length && WHITESPACE_CHAR_PATTERN.test(text[cursor] ?? "")) {
    cursor += ONE;
  }
  return cursor;
}

function consumeBalancedDelimited(
  text: string,
  startIndex: number,
  openChar: string,
  closeChar: string,
): number {
  if (text[startIndex] !== openChar) {
    return NOT_FOUND_INDEX;
  }
  let depth = ZERO;
  for (let index = startIndex; index < text.length; index += ONE) {
    const ch = text[index];
    if (ch === openChar) {
      depth += ONE;
    } else if (ch === closeChar) {
      if (closeChar === CHAR_GREATER_THAN && index > ZERO && text[index - ONE] === CHAR_EQUALS) {
        continue;
      }
      depth -= ONE;
      if (depth === ZERO) {
        return index + ONE;
      }
    }
  }
  return NOT_FOUND_INDEX;
}

function findAssignmentEqualsIndex(header: string): number {
  let parenDepth = ZERO;
  let bracketDepth = ZERO;
  let braceDepth = ZERO;
  let angleDepth = ZERO;

  for (let index = ZERO; index < header.length; index += ONE) {
    const ch = header[index];
    if (ch === CHAR_OPEN_PAREN) {
      parenDepth += ONE;
      continue;
    }
    if (ch === CHAR_CLOSE_PAREN) {
      parenDepth = Math.max(ZERO, parenDepth - ONE);
      continue;
    }
    if (ch === CHAR_OPEN_BRACKET) {
      bracketDepth += ONE;
      continue;
    }
    if (ch === CHAR_CLOSE_BRACKET) {
      bracketDepth = Math.max(ZERO, bracketDepth - ONE);
      continue;
    }
    if (ch === CHAR_OPEN_BRACE) {
      braceDepth += ONE;
      continue;
    }
    if (ch === CHAR_CLOSE_BRACE) {
      braceDepth = Math.max(ZERO, braceDepth - ONE);
      continue;
    }
    if (ch === CHAR_LESS_THAN) {
      angleDepth += ONE;
      continue;
    }
    if (ch === CHAR_GREATER_THAN) {
      if (index > ZERO && header[index - ONE] === CHAR_EQUALS) {
        continue;
      }
      angleDepth = Math.max(ZERO, angleDepth - ONE);
      continue;
    }
    if (
      ch !== CHAR_EQUALS ||
      parenDepth !== ZERO ||
      bracketDepth !== ZERO ||
      braceDepth !== ZERO ||
      angleDepth !== ZERO
    ) {
      continue;
    }
    const prev = index > ZERO ? header[index - ONE] : "";
    const next = header[index + ONE] ?? "";
    if (
      next === CHAR_GREATER_THAN ||
      next === CHAR_EQUALS ||
      prev === CHAR_EQUALS ||
      prev === CHAR_EXCLAMATION ||
      prev === CHAR_LESS_THAN ||
      prev === CHAR_GREATER_THAN
    ) {
      continue;
    }
    return index;
  }
  return NOT_FOUND_INDEX;
}

function findTopLevelArrowInReturnType(header: string, startIndex: number): number {
  let parenDepth = ZERO;
  let bracketDepth = ZERO;
  let braceDepth = ZERO;
  let angleDepth = ZERO;

  for (let index = startIndex; index < header.length; index += ONE) {
    const ch = header[index];
    if (
      parenDepth === ZERO &&
      bracketDepth === ZERO &&
      braceDepth === ZERO &&
      angleDepth === ZERO &&
      header.startsWith(ARROW_TOKEN, index)
    ) {
      return index;
    }
    if (ch === CHAR_OPEN_PAREN) {
      parenDepth += ONE;
    } else if (ch === CHAR_CLOSE_PAREN) {
      parenDepth = Math.max(ZERO, parenDepth - ONE);
    } else if (ch === CHAR_OPEN_BRACKET) {
      bracketDepth += ONE;
    } else if (ch === CHAR_CLOSE_BRACKET) {
      bracketDepth = Math.max(ZERO, bracketDepth - ONE);
    } else if (ch === CHAR_OPEN_BRACE) {
      braceDepth += ONE;
    } else if (ch === CHAR_CLOSE_BRACE) {
      braceDepth = Math.max(ZERO, braceDepth - ONE);
    } else if (ch === CHAR_LESS_THAN) {
      angleDepth += ONE;
    } else if (ch === CHAR_GREATER_THAN) {
      if (index > ZERO && header[index - ONE] === CHAR_EQUALS) {
        continue;
      }
      angleDepth = Math.max(ZERO, angleDepth - ONE);
    } else if (
      parenDepth === ZERO &&
      bracketDepth === ZERO &&
      braceDepth === ZERO &&
      angleDepth === ZERO &&
      (ch === CHAR_SEMICOLON || ch === CHAR_EQUALS)
    ) {
      return NOT_FOUND_INDEX;
    }
  }
  return NOT_FOUND_INDEX;
}

function isDirectAssignedFunctionExpression(codeHeader: string): boolean {
  const equalsIndex = findAssignmentEqualsIndex(codeHeader);
  if (equalsIndex === NOT_FOUND_INDEX) {
    return false;
  }
  const rhs = codeHeader.slice(equalsIndex + ONE).trimStart();
  return DIRECT_ASSIGNED_FUNCTION_PATTERN.test(rhs);
}

function findArrowSignatureEnd(codeHeader: string): number | null {
  const equalsIndex = findAssignmentEqualsIndex(codeHeader);
  if (equalsIndex === NOT_FOUND_INDEX) {
    return null;
  }
  let cursor = skipWhitespace(codeHeader, equalsIndex + ONE);
  if (
    codeHeader.startsWith(TS_ASYNC_KEYWORD, cursor) &&
    WHITESPACE_CHAR_PATTERN.test(codeHeader[cursor + TS_ASYNC_KEYWORD.length] ?? "")
  ) {
    cursor = skipWhitespace(codeHeader, cursor + TS_ASYNC_KEYWORD.length);
  }

  if (codeHeader[cursor] === CHAR_LESS_THAN) {
    const afterGenerics = consumeBalancedDelimited(
      codeHeader,
      cursor,
      CHAR_LESS_THAN,
      CHAR_GREATER_THAN,
    );
    if (afterGenerics === NOT_FOUND_INDEX) {
      return null;
    }
    cursor = skipWhitespace(codeHeader, afterGenerics);
  }

  if (codeHeader[cursor] === CHAR_OPEN_PAREN) {
    const afterParams = consumeBalancedDelimited(
      codeHeader,
      cursor,
      CHAR_OPEN_PAREN,
      CHAR_CLOSE_PAREN,
    );
    if (afterParams === NOT_FOUND_INDEX) {
      return null;
    }
    cursor = skipWhitespace(codeHeader, afterParams);
    let arrowIndex = NOT_FOUND_INDEX;
    if (codeHeader.startsWith(ARROW_TOKEN, cursor)) {
      arrowIndex = cursor;
    } else if (codeHeader[cursor] === CHAR_COLON) {
      arrowIndex = findTopLevelArrowInReturnType(codeHeader, cursor + ONE);
    }
    if (arrowIndex === NOT_FOUND_INDEX) {
      return null;
    }
    return arrowIndex + ARROW_TOKEN.length;
  }

  if (JS_IDENTIFIER_START_PATTERN.test(codeHeader[cursor] ?? "")) {
    cursor += ONE;
    while (
      cursor < codeHeader.length &&
      JS_IDENTIFIER_CHAR_PATTERN.test(codeHeader[cursor] ?? "")
    ) {
      cursor += ONE;
    }
    cursor = skipWhitespace(codeHeader, cursor);
    if (codeHeader.startsWith(ARROW_TOKEN, cursor)) {
      return cursor + ARROW_TOKEN.length;
    }
  }

  return null;
}

const DECLARATIONS: readonly [RegExp, OutlineSymbolKind][] = [
  [FUNCTION_PATTERN, "function"],
  [CLASS_PATTERN, "class"],
  [INTERFACE_PATTERN, "interface"],
  [TYPE_PATTERN, "type"],
  [ENUM_PATTERN, "enum"],
  [NAMESPACE_PATTERN, "namespace"],
  [VAR_DECL_PATTERN, "function"],
];

const MEMBERS: readonly [RegExp, OutlineSymbolKind][] = [
  [CLASS_METHOD_PATTERN, "method"],
  [CLASS_FIELD_PATTERN, "method"],
];

export function extractTsJsSymbols(stripped: StrippedSource): OutlineSymbol[] {
  const { codeLines, noCommentLines } = stripped;
  const symbols: OutlineSymbol[] = [];
  const scopes = new BraceScopes(codeLines);

  for (let lineIdx = ZERO; lineIdx < codeLines.length; lineIdx += ONE) {
    const code = codeLines[lineIdx]?.trim() ?? "";
    const container = scopes.container;
    const patterns = scopes.topLevel || container?.kind === "namespace"
      ? DECLARATIONS
      : container?.kind === "class" ? MEMBERS : [];

    let symbol: OutlineSymbol | null = null;
    let header: ExtractedHeader | undefined;
    for (const [pattern, kind] of patterns) {
      const name = pattern.exec(code)?.[ONE];
      if (!name || (kind === "method" && TS_JS_CONTROL_KEYWORDS.has(name))) {
        continue;
      }
      header = extractHeaderBeforeStop(codeLines, noCommentLines, lineIdx, "ts");
      let signature = normalizeSignature(header.displayHeader);
      if (pattern === VAR_DECL_PATTERN || pattern === CLASS_FIELD_PATTERN) {
        const arrowEnd = findArrowSignatureEnd(header.codeHeader);
        if (arrowEnd !== null) {
          signature = normalizeSignature(header.displayHeader.slice(ZERO, arrowEnd));
          if (header.displayHeader.slice(arrowEnd).trim()) {
            header = undefined;
          }
        } else if (!isDirectAssignedFunctionExpression(header.codeHeader)) {
          break;
        }
      }
      symbol = {
        name,
        kind,
        signature,
        line: lineIdx + FIRST_LINE_NUMBER,
        ...(container ? { parent: container.name } : {}),
      };
      symbols.push(symbol);
      break;
    }
    lineIdx = scopes.advance(lineIdx, symbol, header);
  }

  return symbols;
}
