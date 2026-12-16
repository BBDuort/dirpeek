import type { OutlineSymbol, OutlineSymbolKind } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, NEWLINE_CHAR, ONE, ZERO } from "../../constants.js";
import { BraceScopes } from "./braceScopes.js";
import {
  ARROW_TOKEN,
  CHAR_AT,
  CHAR_CLOSE_BRACE,
  CHAR_CLOSE_BRACKET,
  CHAR_CLOSE_PAREN,
  CHAR_COLON,
  CHAR_COMMA,
  CHAR_DASH,
  CHAR_DOT,
  CHAR_EQUALS,
  CHAR_GREATER_THAN,
  CHAR_LESS_THAN,
  CHAR_OPEN_BRACE,
  CHAR_OPEN_BRACKET,
  CHAR_OPEN_PAREN,
  CHAR_SEMICOLON,
  CHAR_SPACE,
  CHAR_TILDE,
  CSHARP_CONTROL_KEYWORDS,
  MAX_HEADER_LOOKAHEAD_LINES,
  MAX_NESTED_HEADER_LINES,
  NOT_FOUND_INDEX,
} from "./constants.js";
import {
  consumeBalancedDelimited,
  type ExtractedHeader,
  normalizeSignature,
} from "./language.js";
import type { StrippedSource } from "./stripper.js";

const CSHARP_TYPE_MODIFIERS =
  "(?:(?:public|private|protected|internal|static|abstract|sealed|partial|readonly|ref|file|new|unsafe)\\s+)*";
const CSHARP_NAMESPACE_PATTERN = /^namespace\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\b/;
const CSHARP_RECORD_STRUCT_PATTERN = new RegExp(
  `^${CSHARP_TYPE_MODIFIERS}record\\s+struct\\s+(@?[A-Za-z_]\\w*)\\b`,
);
const CSHARP_RECORD_CLASS_PATTERN = new RegExp(
  `^${CSHARP_TYPE_MODIFIERS}record(?:\\s+class)?\\s+(@?[A-Za-z_]\\w*)\\b`,
);
const CSHARP_CLASS_PATTERN = new RegExp(
  `^${CSHARP_TYPE_MODIFIERS}class\\s+(@?[A-Za-z_]\\w*)\\b`,
);
const CSHARP_STRUCT_PATTERN = new RegExp(
  `^${CSHARP_TYPE_MODIFIERS}struct\\s+(@?[A-Za-z_]\\w*)\\b`,
);
const CSHARP_INTERFACE_PATTERN = new RegExp(
  `^${CSHARP_TYPE_MODIFIERS}interface\\s+(@?[A-Za-z_]\\w*)\\b`,
);
const CSHARP_ENUM_PATTERN = new RegExp(
  `^${CSHARP_TYPE_MODIFIERS}enum\\s+(@?[A-Za-z_]\\w*)\\b`,
);
const CSHARP_DELEGATE_PREFIX_PATTERN = new RegExp(`^${CSHARP_TYPE_MODIFIERS}delegate\\s+`);
const CSHARP_METHOD_MODIFIER_PREFIX_PATTERN =
  /^(?:(?:public|private|protected|internal|static|virtual|override|abstract|sealed|extern|unsafe|async|partial|new|readonly|volatile|ref)\s+)+/;
const CSHARP_WHERE_CLAUSE_START_PATTERN = /^where\b/;
const CSHARP_TRAILING_CALLABLE_PATTERN = /(~?@?[A-Za-z_]\w*)$/;
const CSHARP_LEADING_KEYWORD_PATTERN = /^([A-Za-z_]\w*)\b/;
const WHITESPACE_CHAR_PATTERN = /\s/;

const CSHARP_TYPE_PATTERNS: readonly [RegExp, OutlineSymbolKind, boolean][] = [
  [CSHARP_RECORD_STRUCT_PATTERN, "struct", true],
  [CSHARP_RECORD_CLASS_PATTERN, "class", true],
  [CSHARP_CLASS_PATTERN, "class", true],
  [CSHARP_STRUCT_PATTERN, "struct", true],
  [CSHARP_INTERFACE_PATTERN, "interface", true],
  [CSHARP_ENUM_PATTERN, "enum", false],
];

function stripLeadingCSharpAttributes(text: string): string {
  let cursor = ZERO;
  while (cursor < text.length) {
    while (cursor < text.length && WHITESPACE_CHAR_PATTERN.test(text[cursor] ?? "")) {
      cursor += ONE;
    }
    if (text[cursor] !== CHAR_OPEN_BRACKET) {
      break;
    }
    const afterAttr = consumeBalancedDelimited(text, cursor, CHAR_OPEN_BRACKET, CHAR_CLOSE_BRACKET);
    if (afterAttr === NOT_FOUND_INDEX) {
      return "";
    }
    cursor = afterAttr;
  }
  return text.slice(cursor).trimStart();
}

function extractCSharpHeader(
  codeLines: readonly string[],
  noCommentLines: readonly string[],
  startIndex: number,
  stopAtArrow: boolean,
): ExtractedHeader {
  const codeParts: string[] = [];
  const displayParts: string[] = [];
  const closing: string[] = [];
  const limit = startIndex + MAX_HEADER_LOOKAHEAD_LINES;
  const end = Math.min(startIndex + MAX_NESTED_HEADER_LINES, codeLines.length);
  let previous = "";

  for (let lineIdx = startIndex; lineIdx < end; lineIdx += ONE) {
    const code = codeLines[lineIdx] ?? "";
    const display = noCommentLines[lineIdx] ?? "";
    for (let column = ZERO; column < code.length; column += ONE) {
      const ch = code[column];
      if (ch === undefined || WHITESPACE_CHAR_PATTERN.test(ch)) {
        if (display[column]?.trim()) {
          previous = display[column] ?? "";
        }
        continue;
      }
      const expected = closing.at(-ONE);
      if (
        stopAtArrow &&
        expected === undefined &&
        code.startsWith(ARROW_TOKEN, column)
      ) {
        codeParts.push(code.slice(ZERO, column));
        displayParts.push(display.slice(ZERO, column));
        return {
          codeHeader: codeParts.join(CHAR_SPACE),
          displayHeader: displayParts.join(NEWLINE_CHAR),
          endLineIndex: lineIdx,
          stopChar: ARROW_TOKEN,
          stopColumn: column,
        };
      }
      if (ch === expected) {
        if (ch !== CHAR_GREATER_THAN || (previous !== CHAR_EQUALS && previous !== CHAR_DASH)) {
          closing.pop();
        }
      } else if (ch === CHAR_OPEN_PAREN) {
        closing.push(CHAR_CLOSE_PAREN);
      } else if (ch === CHAR_OPEN_BRACKET) {
        closing.push(CHAR_CLOSE_BRACKET);
      } else if (
        ch === CHAR_LESS_THAN &&
        (expected === undefined || expected === CHAR_GREATER_THAN)
      ) {
        closing.push(CHAR_GREATER_THAN);
      } else if (ch === CHAR_OPEN_BRACE || ch === CHAR_SEMICOLON) {
        const terminator =
          ch === CHAR_SEMICOLON && (expected === undefined || expected === CHAR_GREATER_THAN);
        const body = ch === CHAR_OPEN_BRACE && expected === undefined;
        if (terminator || body) {
          codeParts.push(code.slice(ZERO, column));
          displayParts.push(display.slice(ZERO, column));
          return {
            codeHeader: codeParts.join(CHAR_SPACE),
            displayHeader: displayParts.join(NEWLINE_CHAR),
            endLineIndex: lineIdx,
            stopChar: ch,
            stopColumn: column,
          };
        }
        if (ch === CHAR_OPEN_BRACE) {
          closing.push(CHAR_CLOSE_BRACE);
        }
      }
      previous = ch;
    }

    codeParts.push(code);
    displayParts.push(display);
    const awaitingBody =
      previous === CHAR_CLOSE_PAREN ||
      previous === CHAR_CLOSE_BRACE ||
      previous === CHAR_GREATER_THAN ||
      previous === CHAR_COLON;
    if (lineIdx >= limit && closing.length === ZERO && !awaitingBody) {
      break;
    }
  }

  return {
    codeHeader: codeParts.join(CHAR_SPACE),
    displayHeader: displayParts.join(NEWLINE_CHAR),
    endLineIndex: startIndex + codeParts.length - ONE,
    stopChar: "",
    stopColumn: NOT_FOUND_INDEX,
  };
}

function findExpressionBodyEndLine(
  codeLines: readonly string[],
  startLineIndex: number,
  startColumn: number,
): number {
  const end = Math.min(startLineIndex + MAX_NESTED_HEADER_LINES, codeLines.length);
  let braceDepth = ZERO;
  let parenDepth = ZERO;
  let bracketDepth = ZERO;

  for (let lineIdx = startLineIndex; lineIdx < end; lineIdx += ONE) {
    const code = codeLines[lineIdx] ?? "";
    const colStart = lineIdx === startLineIndex ? startColumn : ZERO;
    for (let column = colStart; column < code.length; column += ONE) {
      const ch = code[column];
      if (ch === CHAR_OPEN_BRACE) {
        braceDepth += ONE;
      } else if (ch === CHAR_CLOSE_BRACE) {
        braceDepth = Math.max(ZERO, braceDepth - ONE);
      } else if (ch === CHAR_OPEN_PAREN) {
        parenDepth += ONE;
      } else if (ch === CHAR_CLOSE_PAREN) {
        parenDepth = Math.max(ZERO, parenDepth - ONE);
      } else if (ch === CHAR_OPEN_BRACKET) {
        bracketDepth += ONE;
      } else if (ch === CHAR_CLOSE_BRACKET) {
        bracketDepth = Math.max(ZERO, bracketDepth - ONE);
      } else if (
        ch === CHAR_SEMICOLON &&
        braceDepth === ZERO &&
        parenDepth === ZERO &&
        bracketDepth === ZERO
      ) {
        return lineIdx;
      }
    }
  }
  return startLineIndex;
}

function stripTrailingClausesAfterParams(header: string): string {
  let parenDepth = ZERO;
  let bracketDepth = ZERO;
  let angleDepth = ZERO;
  let sawClosedParen = false;

  for (let index = ZERO; index < header.length; index += ONE) {
    const ch = header[index];
    if (ch === CHAR_OPEN_PAREN) {
      parenDepth += ONE;
      continue;
    }
    if (ch === CHAR_CLOSE_PAREN) {
      parenDepth = Math.max(ZERO, parenDepth - ONE);
      if (parenDepth === ZERO) {
        sawClosedParen = true;
      }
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
    if (ch === CHAR_LESS_THAN) {
      angleDepth += ONE;
      continue;
    }
    if (ch === CHAR_GREATER_THAN) {
      angleDepth = Math.max(ZERO, angleDepth - ONE);
      continue;
    }
    if (!sawClosedParen || parenDepth !== ZERO || bracketDepth !== ZERO || angleDepth !== ZERO) {
      continue;
    }
    if (ch === CHAR_COLON) {
      return header.slice(ZERO, index).trimEnd();
    }
    if (
      (index === ZERO || WHITESPACE_CHAR_PATTERN.test(header[index - ONE] ?? "")) &&
      CSHARP_WHERE_CLAUSE_START_PATTERN.test(header.slice(index))
    ) {
      return header.slice(ZERO, index).trimEnd();
    }
  }
  return header.trimEnd();
}

function findLastTopLevelOpenParen(header: string): number {
  let parenDepth = ZERO;
  let bracketDepth = ZERO;
  let angleDepth = ZERO;
  let lastOpen = NOT_FOUND_INDEX;

  for (let index = ZERO; index < header.length; index += ONE) {
    const ch = header[index];
    if (ch === CHAR_OPEN_PAREN) {
      if (parenDepth === ZERO && bracketDepth === ZERO && angleDepth === ZERO) {
        lastOpen = index;
      }
      parenDepth += ONE;
    } else if (ch === CHAR_CLOSE_PAREN) {
      parenDepth = Math.max(ZERO, parenDepth - ONE);
    } else if (ch === CHAR_OPEN_BRACKET) {
      bracketDepth += ONE;
    } else if (ch === CHAR_CLOSE_BRACKET) {
      bracketDepth = Math.max(ZERO, bracketDepth - ONE);
    } else if (ch === CHAR_LESS_THAN) {
      angleDepth += ONE;
    } else if (ch === CHAR_GREATER_THAN) {
      angleDepth = Math.max(ZERO, angleDepth - ONE);
    }
  }
  return lastOpen;
}

function containsTopLevelAssignmentOrDelimiter(text: string): boolean {
  let parenDepth = ZERO;
  let bracketDepth = ZERO;
  let angleDepth = ZERO;
  for (let index = ZERO; index < text.length; index += ONE) {
    const ch = text[index];
    if (ch === CHAR_OPEN_PAREN) {
      parenDepth += ONE;
    } else if (ch === CHAR_CLOSE_PAREN) {
      parenDepth = Math.max(ZERO, parenDepth - ONE);
    } else if (ch === CHAR_OPEN_BRACKET) {
      bracketDepth += ONE;
    } else if (ch === CHAR_CLOSE_BRACKET) {
      bracketDepth = Math.max(ZERO, bracketDepth - ONE);
    } else if (ch === CHAR_LESS_THAN) {
      angleDepth += ONE;
    } else if (ch === CHAR_GREATER_THAN) {
      angleDepth = Math.max(ZERO, angleDepth - ONE);
    } else if (
      parenDepth === ZERO &&
      bracketDepth === ZERO &&
      angleDepth === ZERO &&
      (ch === CHAR_EQUALS || ch === CHAR_SEMICOLON || ch === CHAR_COMMA)
    ) {
      return true;
    }
  }
  return false;
}

function stripTrailingGenerics(text: string): string {
  const trimmed = text.trimEnd();
  if (!trimmed.endsWith(CHAR_GREATER_THAN)) {
    return trimmed;
  }
  let depth = ZERO;
  for (let index = trimmed.length - ONE; index >= ZERO; index -= ONE) {
    const ch = trimmed[index];
    if (ch === CHAR_GREATER_THAN) {
      depth += ONE;
    } else if (ch === CHAR_LESS_THAN) {
      depth -= ONE;
      if (depth === ZERO) {
        return trimmed.slice(ZERO, index).trimEnd();
      }
    }
  }
  return trimmed;
}

function stripCSharpMethodModifiersAndAttributes(text: string): string {
  let current = text.trimStart();
  let changed = true;
  while (changed) {
    changed = false;
    const afterAttrs = stripLeadingCSharpAttributes(current);
    if (afterAttrs !== current) {
      current = afterAttrs;
      changed = true;
    }
    const modMatch = CSHARP_METHOD_MODIFIER_PREFIX_PATTERN.exec(current);
    if (modMatch !== null) {
      current = current.slice(modMatch[ZERO].length).trimStart();
      changed = true;
    }
  }
  return current;
}

function parseCSharpDelegateName(codeHeader: string): string | null {
  const stripped = stripLeadingCSharpAttributes(codeHeader.trim());
  const prefixMatch = CSHARP_DELEGATE_PREFIX_PATTERN.exec(stripped);
  if (prefixMatch === null) {
    return null;
  }
  const rest = stripTrailingClausesAfterParams(stripped.slice(prefixMatch[ZERO].length));
  const paramOpenIdx = findLastTopLevelOpenParen(rest);
  if (paramOpenIdx === NOT_FOUND_INDEX) {
    return null;
  }
  const beforeParams = stripTrailingGenerics(rest.slice(ZERO, paramOpenIdx));
  const nameMatch = CSHARP_TRAILING_CALLABLE_PATTERN.exec(beforeParams);
  return nameMatch?.[ONE] ?? null;
}

function parseCSharpCallable(codeHeader: string, containerName: string): string | null {
  const stripped = stripLeadingCSharpAttributes(codeHeader.trim());
  const head = stripTrailingClausesAfterParams(stripped);
  const paramOpenIdx = findLastTopLevelOpenParen(head);
  if (paramOpenIdx === NOT_FOUND_INDEX) {
    return null;
  }
  const paramCloseEnd = consumeBalancedDelimited(
    head,
    paramOpenIdx,
    CHAR_OPEN_PAREN,
    CHAR_CLOSE_PAREN,
  );
  if (paramCloseEnd === NOT_FOUND_INDEX || head.slice(paramCloseEnd).trim().length > ZERO) {
    return null;
  }

  const beforeParams = head.slice(ZERO, paramOpenIdx).trim();
  if (beforeParams.length === ZERO || containsTopLevelAssignmentOrDelimiter(beforeParams)) {
    return null;
  }

  const withoutModifiers = stripTrailingGenerics(
    stripCSharpMethodModifiersAndAttributes(beforeParams),
  );
  const nameMatch = CSHARP_TRAILING_CALLABLE_PATTERN.exec(withoutModifiers);
  const name = nameMatch?.[ONE];
  if (name === undefined) {
    return null;
  }

  const bareName = name.startsWith(CHAR_TILDE)
    ? name.slice(ONE)
    : name.startsWith(CHAR_AT)
      ? name.slice(ONE)
      : name;
  if (CSHARP_CONTROL_KEYWORDS.has(bareName)) {
    return null;
  }

  let beforeName = withoutModifiers.slice(ZERO, nameMatch?.index ?? ZERO).trimEnd();
  if (beforeName.endsWith(CHAR_DOT)) {
    const lastSpaceIdx = beforeName.lastIndexOf(CHAR_SPACE);
    if (lastSpaceIdx === NOT_FOUND_INDEX) {
      return null;
    }
    beforeName = beforeName.slice(ZERO, lastSpaceIdx).trim();
  }

  if (beforeName.length === ZERO) {
    return name === containerName || name === `${CHAR_TILDE}${containerName}` ? name : null;
  }

  const leadingWord = CSHARP_LEADING_KEYWORD_PATTERN.exec(beforeName)?.[ONE];
  if (leadingWord !== undefined && CSHARP_CONTROL_KEYWORDS.has(leadingWord)) {
    return null;
  }
  return name;
}

function advanceHeaderLines(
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

export function extractCSharpSymbols(stripped: StrippedSource): OutlineSymbol[] {
  const { codeLines, noCommentLines } = stripped;
  const symbols: OutlineSymbol[] = [];
  const scopes = new BraceScopes(codeLines);
  let fileNamespace: string | undefined;

  for (let lineIdx = ZERO; lineIdx < codeLines.length; lineIdx += ONE) {
    const trimmedCode = codeLines[lineIdx]?.trim() ?? "";
    const lineNumber = lineIdx + FIRST_LINE_NUMBER;
    const container = scopes.container;
    const isNamespaceContainer = container?.kind === "namespace";
    const isTypeContainer =
      container?.kind === "class" ||
      container?.kind === "struct" ||
      container?.kind === "interface";
    const canDeclareNamespace = scopes.topLevel || isNamespaceContainer;
    const canDeclareType = scopes.topLevel || isNamespaceContainer || isTypeContainer;

    let matchedSymbol: OutlineSymbol | null = null;
    let header: ExtractedHeader | undefined;
    let exprEndLineIndex: number | undefined;

    if (canDeclareType && trimmedCode.length > ZERO) {
      const declText = stripLeadingCSharpAttributes(trimmedCode);
      if (declText.length > ZERO) {
        const parentName = container?.name ?? fileNamespace;
        const nsMatch = canDeclareNamespace ? CSHARP_NAMESPACE_PATTERN.exec(declText) : null;
        if (nsMatch?.[ONE] !== undefined) {
          header = extractCSharpHeader(codeLines, noCommentLines, lineIdx, false);
          if (header.stopChar === CHAR_OPEN_BRACE || header.stopChar === CHAR_SEMICOLON) {
            matchedSymbol = {
              name: nsMatch[ONE],
              kind: "namespace",
              signature: normalizeSignature(header.displayHeader),
              line: lineNumber,
              ...(isNamespaceContainer && container !== undefined ? { parent: container.name } : {}),
            };
            if (header.stopChar === CHAR_SEMICOLON) {
              fileNamespace = nsMatch[ONE];
            }
          }
        } else {
          for (const [pattern, kind, allowSemicolon] of CSHARP_TYPE_PATTERNS) {
            const match = pattern.exec(declText);
            if (match?.[ONE] !== undefined) {
              header = extractCSharpHeader(codeLines, noCommentLines, lineIdx, false);
              if (
                header.stopChar === CHAR_OPEN_BRACE ||
                (allowSemicolon && header.stopChar === CHAR_SEMICOLON)
              ) {
                matchedSymbol = {
                  name: match[ONE],
                  kind,
                  signature: normalizeSignature(header.displayHeader),
                  line: lineNumber,
                  ...(parentName !== undefined ? { parent: parentName } : {}),
                };
              }
              break;
            }
          }

          if (matchedSymbol === null && CSHARP_DELEGATE_PREFIX_PATTERN.test(declText)) {
            header = extractCSharpHeader(codeLines, noCommentLines, lineIdx, false);
            if (header.stopChar === CHAR_SEMICOLON) {
              const delegateName = parseCSharpDelegateName(header.codeHeader);
              if (delegateName !== null) {
                matchedSymbol = {
                  name: delegateName,
                  kind: "type",
                  signature: normalizeSignature(header.displayHeader),
                  line: lineNumber,
                  ...(parentName !== undefined ? { parent: parentName } : {}),
                };
              }
            }
          }

          if (
            matchedSymbol === null &&
            isTypeContainer &&
            container !== undefined &&
            declText.includes(CHAR_OPEN_PAREN)
          ) {
            header = extractCSharpHeader(codeLines, noCommentLines, lineIdx, true);
            if (
              header.stopChar === CHAR_OPEN_BRACE ||
              header.stopChar === CHAR_SEMICOLON ||
              header.stopChar === ARROW_TOKEN
            ) {
              const callableName = parseCSharpCallable(header.codeHeader, container.name);
              if (callableName !== null) {
                matchedSymbol = {
                  name: callableName,
                  kind: "method",
                  signature: normalizeSignature(header.displayHeader),
                  line: lineNumber,
                  parent: container.name,
                };
                if (header.stopChar === ARROW_TOKEN) {
                  exprEndLineIndex = findExpressionBodyEndLine(
                    codeLines,
                    header.endLineIndex,
                    header.stopColumn + ARROW_TOKEN.length,
                  );
                }
              }
            }
          }
        }
      }
    }

    if (matchedSymbol !== null) {
      if (exprEndLineIndex !== undefined && exprEndLineIndex > lineIdx) {
        matchedSymbol.endLine = exprEndLineIndex + FIRST_LINE_NUMBER;
      } else if (
        header !== undefined &&
        header.stopChar !== CHAR_OPEN_BRACE &&
        header.endLineIndex > lineIdx
      ) {
        matchedSymbol.endLine = header.endLineIndex + FIRST_LINE_NUMBER;
      }
      symbols.push(matchedSymbol);
    }

    if (matchedSymbol !== null && header !== undefined && header.stopChar === CHAR_OPEN_BRACE) {
      lineIdx = scopes.advance(lineIdx, matchedSymbol, header);
    } else if (matchedSymbol !== null && exprEndLineIndex !== undefined) {
      lineIdx = advanceHeaderLines(scopes, lineIdx, exprEndLineIndex);
    } else if (matchedSymbol !== null && header !== undefined && header.endLineIndex > lineIdx) {
      lineIdx = advanceHeaderLines(scopes, lineIdx, header.endLineIndex);
    } else {
      lineIdx = scopes.advance(lineIdx, null);
    }
  }

  return symbols;
}
