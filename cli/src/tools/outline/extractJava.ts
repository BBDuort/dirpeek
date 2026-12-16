import type { OutlineSymbol, OutlineSymbolKind } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, ONE, ZERO } from "../../constants.js";
import { BraceScopes } from "./braceScopes.js";
import {
  CHAR_CLOSE_BRACKET,
  CHAR_CLOSE_PAREN,
  CHAR_COMMA,
  CHAR_EQUALS,
  CHAR_GREATER_THAN,
  CHAR_LESS_THAN,
  CHAR_OPEN_BRACE,
  CHAR_OPEN_BRACKET,
  CHAR_OPEN_PAREN,
  CHAR_SEMICOLON,
  JAVA_CONTROL_KEYWORDS,
  NOT_FOUND_INDEX,
} from "./constants.js";
import {
  consumeBalancedDelimited,
  type ExtractedHeader,
  extractHeaderBeforeStop,
  normalizeSignature,
  stripLeadingAtAnnotations,
} from "./language.js";
import type { StrippedSource } from "./stripper.js";

const JAVA_TYPE_MODIFIERS =
  "(?:(?:public|protected|private|abstract|static|final|sealed|non-sealed|strictfp)\\s+)*";
const JAVA_ANNOTATION_TYPE_PATTERN = new RegExp(
  `^${JAVA_TYPE_MODIFIERS}@interface\\s+([A-Za-z_$][\\w$]*)\\b`,
);
const JAVA_INTERFACE_PATTERN = new RegExp(
  `^${JAVA_TYPE_MODIFIERS}interface\\s+([A-Za-z_$][\\w$]*)\\b`,
);
const JAVA_CLASS_PATTERN = new RegExp(
  `^${JAVA_TYPE_MODIFIERS}class\\s+([A-Za-z_$][\\w$]*)\\b`,
);
const JAVA_ENUM_PATTERN = new RegExp(
  `^${JAVA_TYPE_MODIFIERS}enum\\s+([A-Za-z_$][\\w$]*)\\b`,
);
const JAVA_RECORD_PATTERN = new RegExp(
  `^${JAVA_TYPE_MODIFIERS}record\\s+([A-Za-z_$][\\w$]*)\\b`,
);
const JAVA_METHOD_MODIFIER_PREFIX_PATTERN =
  /^(?:(?:public|protected|private|static|abstract|final|synchronized|native|strictfp|default)\s+)+/;
const JAVA_METHOD_GENERIC_START_PATTERN =
  /^(?:(?:public|protected|private|static|abstract|final|synchronized|native|strictfp|default)\s+)*</;
const JAVA_TRAILING_IDENTIFIER_PATTERN = /([A-Za-z_$][\w$]*)$/;
const JAVA_LEADING_KEYWORD_PATTERN = /^([A-Za-z_$][\w$]*)\b/;

const JAVA_TYPE_PATTERNS: readonly [RegExp, OutlineSymbolKind][] = [
  [JAVA_ANNOTATION_TYPE_PATTERN, "interface"],
  [JAVA_INTERFACE_PATTERN, "interface"],
  [JAVA_CLASS_PATTERN, "class"],
  [JAVA_ENUM_PATTERN, "enum"],
  [JAVA_RECORD_PATTERN, "class"],
];

function findFirstTopLevelOpenParen(text: string): number {
  let angleDepth = ZERO;
  let bracketDepth = ZERO;
  for (let index = ZERO; index < text.length; index += ONE) {
    const ch = text[index];
    if (ch === CHAR_LESS_THAN) {
      angleDepth += ONE;
    } else if (ch === CHAR_GREATER_THAN) {
      angleDepth = Math.max(ZERO, angleDepth - ONE);
    } else if (ch === CHAR_OPEN_BRACKET) {
      bracketDepth += ONE;
    } else if (ch === CHAR_CLOSE_BRACKET) {
      bracketDepth = Math.max(ZERO, bracketDepth - ONE);
    } else if (ch === CHAR_OPEN_PAREN && angleDepth === ZERO && bracketDepth === ZERO) {
      return index;
    }
  }
  return NOT_FOUND_INDEX;
}

function containsTopLevelAssignmentOrDelimiter(text: string): boolean {
  let angleDepth = ZERO;
  let bracketDepth = ZERO;
  let parenDepth = ZERO;
  for (let index = ZERO; index < text.length; index += ONE) {
    const ch = text[index];
    if (ch === CHAR_LESS_THAN) {
      angleDepth += ONE;
    } else if (ch === CHAR_GREATER_THAN) {
      angleDepth = Math.max(ZERO, angleDepth - ONE);
    } else if (ch === CHAR_OPEN_BRACKET) {
      bracketDepth += ONE;
    } else if (ch === CHAR_CLOSE_BRACKET) {
      bracketDepth = Math.max(ZERO, bracketDepth - ONE);
    } else if (ch === CHAR_OPEN_PAREN) {
      parenDepth += ONE;
    } else if (ch === CHAR_CLOSE_PAREN) {
      parenDepth = Math.max(ZERO, parenDepth - ONE);
    } else if (
      angleDepth === ZERO &&
      bracketDepth === ZERO &&
      parenDepth === ZERO &&
      (ch === CHAR_EQUALS || ch === CHAR_SEMICOLON || ch === CHAR_COMMA)
    ) {
      return true;
    }
  }
  return false;
}

function stripJavaMethodModifiersAndAnnotations(text: string): string {
  let current = text.trimStart();
  let changed = true;
  while (changed) {
    changed = false;
    const afterAnnotations = stripLeadingAtAnnotations(current, false);
    if (afterAnnotations !== current) {
      current = afterAnnotations;
      changed = true;
    }
    const modMatch = JAVA_METHOD_MODIFIER_PREFIX_PATTERN.exec(current);
    if (modMatch !== null) {
      current = current.slice(modMatch[ZERO].length).trimStart();
      changed = true;
    }
  }
  return current;
}

function parseJavaCallable(codeHeader: string, containerName: string): string | null {
  const withoutAnnotations = stripLeadingAtAnnotations(codeHeader.trim(), false);
  const openParenIdx = findFirstTopLevelOpenParen(withoutAnnotations);
  if (openParenIdx === NOT_FOUND_INDEX) {
    return null;
  }
  const closeParenEnd = consumeBalancedDelimited(
    withoutAnnotations,
    openParenIdx,
    CHAR_OPEN_PAREN,
    CHAR_CLOSE_PAREN,
  );
  if (closeParenEnd === NOT_FOUND_INDEX) {
    return null;
  }

  const beforeParen = withoutAnnotations.slice(ZERO, openParenIdx).trim();
  if (beforeParen.length === ZERO || containsTopLevelAssignmentOrDelimiter(beforeParen)) {
    return null;
  }

  let remainder = stripJavaMethodModifiersAndAnnotations(beforeParen);
  if (remainder.startsWith(CHAR_LESS_THAN)) {
    const afterGenerics = consumeBalancedDelimited(
      remainder,
      ZERO,
      CHAR_LESS_THAN,
      CHAR_GREATER_THAN,
    );
    if (afterGenerics === NOT_FOUND_INDEX) {
      return null;
    }
    remainder = stripJavaMethodModifiersAndAnnotations(remainder.slice(afterGenerics));
  }

  const nameMatch = JAVA_TRAILING_IDENTIFIER_PATTERN.exec(remainder);
  const name = nameMatch?.[ONE];
  if (name === undefined || JAVA_CONTROL_KEYWORDS.has(name)) {
    return null;
  }

  const returnTypePart = remainder.slice(ZERO, nameMatch?.index ?? ZERO).trim();
  if (returnTypePart.length === ZERO) {
    return name === containerName ? name : null;
  }

  const leadingReturnWord = JAVA_LEADING_KEYWORD_PATTERN.exec(returnTypePart)?.[ONE];
  if (leadingReturnWord !== undefined && JAVA_CONTROL_KEYWORDS.has(leadingReturnWord)) {
    return null;
  }
  return name;
}

function advanceHeaderWithoutBrace(
  scopes: BraceScopes,
  startLineIndex: number,
  endLineIndex: number,
): number {
  let cursor = startLineIndex;
  for (let index = startLineIndex; index <= endLineIndex; index += ONE) {
    cursor = scopes.advance(index, null);
  }
  return cursor;
}

export function extractJavaSymbols(stripped: StrippedSource): OutlineSymbol[] {
  const { codeLines, noCommentLines } = stripped;
  const symbols: OutlineSymbol[] = [];
  const scopes = new BraceScopes(codeLines);

  for (let lineIdx = ZERO; lineIdx < codeLines.length; lineIdx += ONE) {
    const trimmedCode = codeLines[lineIdx]?.trim() ?? "";
    const lineNumber = lineIdx + FIRST_LINE_NUMBER;
    const container = scopes.container;
    const isTypeContainer =
      container?.kind === "class" ||
      container?.kind === "interface" ||
      container?.kind === "enum";
    const canDeclareType = scopes.topLevel || isTypeContainer;

    let matchedSymbol: OutlineSymbol | null = null;
    let header: ExtractedHeader | undefined;

    if (canDeclareType && trimmedCode.length > ZERO) {
      const declText = stripLeadingAtAnnotations(trimmedCode, true);
      if (declText.length > ZERO) {
        for (const [pattern, kind] of JAVA_TYPE_PATTERNS) {
          const match = pattern.exec(declText);
          if (match?.[ONE] !== undefined) {
            header = extractHeaderBeforeStop(codeLines, noCommentLines, lineIdx);
            if (header.stopChar === CHAR_OPEN_BRACE) {
              matchedSymbol = {
                name: match[ONE],
                kind,
                signature: normalizeSignature(header.displayHeader),
                line: lineNumber,
                ...(isTypeContainer && container !== undefined ? { parent: container.name } : {}),
              };
            }
            break;
          }
        }

        if (
          matchedSymbol === null &&
          isTypeContainer &&
          container !== undefined &&
          (declText.includes(CHAR_OPEN_PAREN) || JAVA_METHOD_GENERIC_START_PATTERN.test(declText))
        ) {
          header = extractHeaderBeforeStop(codeLines, noCommentLines, lineIdx);
          if (header.stopChar === CHAR_OPEN_BRACE || header.stopChar === CHAR_SEMICOLON) {
            const callableName = parseJavaCallable(header.codeHeader, container.name);
            if (callableName !== null) {
              matchedSymbol = {
                name: callableName,
                kind: "method",
                signature: normalizeSignature(header.displayHeader),
                line: lineNumber,
                parent: container.name,
              };
            }
          }
        }
      }
    }

    if (matchedSymbol !== null) {
      if (header !== undefined && header.stopChar !== CHAR_OPEN_BRACE && header.endLineIndex > lineIdx) {
        matchedSymbol.endLine = header.endLineIndex + FIRST_LINE_NUMBER;
      }
      symbols.push(matchedSymbol);
    }

    if (matchedSymbol !== null && header !== undefined && header.stopChar === CHAR_OPEN_BRACE) {
      lineIdx = scopes.advance(lineIdx, matchedSymbol, header);
    } else if (matchedSymbol !== null && header !== undefined && header.endLineIndex > lineIdx) {
      lineIdx = advanceHeaderWithoutBrace(scopes, lineIdx, header.endLineIndex);
    } else {
      lineIdx = scopes.advance(lineIdx, null);
    }
  }

  return symbols;
}
