import type { OutlineSymbol } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, NEWLINE_CHAR, ONE, ZERO } from "../../constants.js";
import { BraceScopes } from "./braceScopes.js";
import {
  CHAR_AMPERSAND,
  CHAR_BACKTICK,
  CHAR_CLOSE_BRACE,
  CHAR_CLOSE_BRACKET,
  CHAR_CLOSE_PAREN,
  CHAR_COLON,
  CHAR_COMMA,
  CHAR_DASH,
  CHAR_DOT,
  CHAR_EQUALS,
  CHAR_EXCLAMATION,
  CHAR_GREATER_THAN,
  CHAR_LESS_THAN,
  CHAR_OPEN_BRACE,
  CHAR_OPEN_BRACKET,
  CHAR_OPEN_PAREN,
  CHAR_PIPE,
  CHAR_QUESTION,
  CHAR_SEMICOLON,
  CHAR_SPACE,
  KOTLIN_COMPANION_DEFAULT_NAME,
  MAX_HEADER_LOOKAHEAD_LINES,
  MAX_NESTED_HEADER_LINES,
  NOT_FOUND_INDEX,
  TWO,
} from "./constants.js";
import {
  consumeBalancedDelimited,
  type ExtractedHeader,
  normalizeSignature,
  stripLeadingAtAnnotations,
} from "./language.js";
import type { StrippedSource } from "./stripper.js";

const KOTLIN_INTERFACE_PATTERN =
  /^(?:(?:public|private|protected|internal|expect|actual|sealed|fun)\s+)*interface\s+([A-Za-z_]\w*|`[^`\n]+`)/;
const KOTLIN_ENUM_CLASS_PATTERN =
  /^(?:(?:public|private|protected|internal|expect|actual|inner)\s+)*enum\s+class\s+([A-Za-z_]\w*|`[^`\n]+`)/;
const KOTLIN_CLASS_PATTERN =
  /^(?:(?:public|private|protected|internal|expect|actual|final|open|abstract|sealed|inner|data|annotation|value|inline)\s+)*class\s+([A-Za-z_]\w*|`[^`\n]+`)/;
const KOTLIN_COMPANION_OBJECT_PATTERN =
  /^(?:(?:public|private|protected|internal|expect|actual)\s+)*companion\s+object(?:\s+([A-Za-z_]\w*|`[^`\n]+`))?(?=\s*(?:[:{]|$))/;
const KOTLIN_OBJECT_PATTERN =
  /^(?:(?:public|private|protected|internal|expect|actual|data)\s+)*object\s+([A-Za-z_]\w*|`[^`\n]+`)/;
const KOTLIN_TYPEALIAS_PATTERN =
  /^(?:(?:public|private|protected|internal|expect|actual)\s+)*typealias\s+([A-Za-z_]\w*|`[^`\n]+`)/;
const KOTLIN_FUN_PREFIX_PATTERN =
  /^(?:(?:public|private|protected|internal|expect|actual|final|open|abstract|override|inline|noinline|crossinline|tailrec|operator|infix|external|suspend)\s+)*fun\b/;
const KOTLIN_CONTINUATION_END_PATTERN = /\bwhere\s*$|->\s*$/;
const KOTLIN_TYPE_NEXT_LINE_PATTERN = /^(?:\{|:|where\b|constructor\b)/;
const KOTLIN_EQUALS_NEXT_LINE_PATTERN = /^=(?![=>])/;
const KOTLIN_IDENTIFIER_PATTERN = /^(?:[A-Za-z_]\w*|`[^`\n]+`)$/;
const KOTLIN_RECEIVER_TYPE_PATTERN = /([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*$/;
const WHITESPACE_CHAR_PATTERN = /\s/;

type KotlinHeaderMode = "function" | "typealias" | "type";

function unquoteBackticks(raw: string): string {
  if (raw.length >= TWO && raw.startsWith(CHAR_BACKTICK) && raw.endsWith(CHAR_BACKTICK)) {
    return raw.slice(ONE, -ONE);
  }
  return raw;
}

function findNextNonBlankCodeLine(codeLines: readonly string[], startIndex: number): string {
  const limit = Math.min(codeLines.length, startIndex + MAX_HEADER_LOOKAHEAD_LINES);
  for (let index = startIndex; index < limit; index += ONE) {
    const trimmed = codeLines[index]?.trim() ?? "";
    if (trimmed.length > ZERO) {
      return trimmed;
    }
  }
  return "";
}

function isStandaloneEquals(code: string, column: number, previous: string): boolean {
  const nextCh = code[column + ONE];
  return (
    nextCh !== CHAR_EQUALS &&
    nextCh !== CHAR_GREATER_THAN &&
    previous !== CHAR_EQUALS &&
    previous !== CHAR_EXCLAMATION &&
    previous !== CHAR_LESS_THAN &&
    previous !== CHAR_GREATER_THAN
  );
}

function extractKotlinHeader(
  codeLines: readonly string[],
  noCommentLines: readonly string[],
  startIndex: number,
  mode: KotlinHeaderMode,
): ExtractedHeader {
  const codeParts: string[] = [];
  const displayParts: string[] = [];
  const closing: string[] = [];
  const end = Math.min(startIndex + MAX_NESTED_HEADER_LINES, codeLines.length);
  let previous = "";
  let inBacktick = false;

  for (let lineIdx = startIndex; lineIdx < end; lineIdx += ONE) {
    const code = codeLines[lineIdx] ?? "";
    const display = noCommentLines[lineIdx] ?? "";
    for (let column = ZERO; column < code.length; column += ONE) {
      const ch = code[column];
      if (ch === undefined) {
        continue;
      }
      if (ch === CHAR_BACKTICK) {
        inBacktick = !inBacktick;
        previous = ch;
        continue;
      }
      if (inBacktick) {
        continue;
      }
      if (WHITESPACE_CHAR_PATTERN.test(ch)) {
        if (display[column]?.trim()) {
          previous = display[column] ?? "";
        }
        continue;
      }
      const expected = closing.at(-ONE);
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
      } else if (ch === CHAR_OPEN_BRACE) {
        if (expected === undefined && mode !== "typealias") {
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
        closing.push(CHAR_CLOSE_BRACE);
      } else if (
        ch === CHAR_SEMICOLON &&
        (expected === undefined || expected === CHAR_GREATER_THAN)
      ) {
        codeParts.push(code.slice(ZERO, column));
        displayParts.push(display.slice(ZERO, column));
        return {
          codeHeader: codeParts.join(CHAR_SPACE),
          displayHeader: displayParts.join(NEWLINE_CHAR),
          endLineIndex: lineIdx,
          stopChar: ch,
          stopColumn: column,
        };
      } else if (
        mode === "function" &&
        ch === CHAR_EQUALS &&
        expected === undefined &&
        isStandaloneEquals(code, column, previous)
      ) {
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
      previous = ch;
    }

    codeParts.push(code);
    displayParts.push(display);
    if (closing.length > ZERO) {
      continue;
    }

    const nextCode = findNextNonBlankCodeLine(codeLines, lineIdx + ONE);
    const trimmedCode = code.trimEnd();
    if (mode === "typealias") {
      const continues =
        previous === CHAR_EQUALS ||
        previous === CHAR_COMMA ||
        previous === CHAR_PIPE ||
        previous === CHAR_AMPERSAND ||
        KOTLIN_CONTINUATION_END_PATTERN.test(trimmedCode) ||
        KOTLIN_EQUALS_NEXT_LINE_PATTERN.test(nextCode);
      if (!continues) {
        break;
      }
      continue;
    }

    const continues =
      previous === CHAR_COLON ||
      previous === CHAR_COMMA ||
      KOTLIN_CONTINUATION_END_PATTERN.test(trimmedCode) ||
      KOTLIN_TYPE_NEXT_LINE_PATTERN.test(nextCode) ||
      (mode === "function" && KOTLIN_EQUALS_NEXT_LINE_PATTERN.test(nextCode));
    if (!continues) {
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

function stripBalancedGenerics(value: string): string {
  let result = "";
  let depth = ZERO;
  for (let index = ZERO; index < value.length; index += ONE) {
    const ch = value[index];
    if (ch === CHAR_LESS_THAN) {
      depth += ONE;
      continue;
    }
    if (ch === CHAR_GREATER_THAN) {
      depth = Math.max(ZERO, depth - ONE);
      continue;
    }
    if (depth === ZERO && ch !== undefined) {
      result += ch;
    }
  }
  return result.replace(/\s+/g, CHAR_SPACE).trim();
}

function findKotlinParamOpenIndex(remainder: string): number {
  let cursor = ZERO;
  while (cursor < remainder.length) {
    const ch = remainder[cursor];
    if (ch === CHAR_BACKTICK) {
      const closeIdx = remainder.indexOf(CHAR_BACKTICK, cursor + ONE);
      if (closeIdx === NOT_FOUND_INDEX) {
        return NOT_FOUND_INDEX;
      }
      cursor = closeIdx + ONE;
      continue;
    }
    if (ch === CHAR_LESS_THAN) {
      const afterAngle = consumeBalancedDelimited(
        remainder,
        cursor,
        CHAR_LESS_THAN,
        CHAR_GREATER_THAN,
      );
      if (afterAngle === NOT_FOUND_INDEX) {
        return NOT_FOUND_INDEX;
      }
      cursor = afterAngle;
      continue;
    }
    if (ch === CHAR_OPEN_PAREN) {
      const afterParen = consumeBalancedDelimited(
        remainder,
        cursor,
        CHAR_OPEN_PAREN,
        CHAR_CLOSE_PAREN,
      );
      if (afterParen !== NOT_FOUND_INDEX) {
        let probe = afterParen;
        while (probe < remainder.length && WHITESPACE_CHAR_PATTERN.test(remainder[probe] ?? "")) {
          probe += ONE;
        }
        if (remainder[probe] === CHAR_QUESTION) {
          probe += ONE;
          while (probe < remainder.length && WHITESPACE_CHAR_PATTERN.test(remainder[probe] ?? "")) {
            probe += ONE;
          }
        }
        if (remainder[probe] === CHAR_DOT) {
          cursor = probe + ONE;
          continue;
        }
      }
      return cursor;
    }
    cursor += ONE;
  }
  return NOT_FOUND_INDEX;
}

function findLastTopLevelDot(value: string): number {
  let angleDepth = ZERO;
  let parenDepth = ZERO;
  let inBacktick = false;
  let lastDot = NOT_FOUND_INDEX;
  for (let index = ZERO; index < value.length; index += ONE) {
    const ch = value[index];
    if (ch === CHAR_BACKTICK) {
      inBacktick = !inBacktick;
      continue;
    }
    if (inBacktick) {
      continue;
    }
    if (ch === CHAR_LESS_THAN) {
      angleDepth += ONE;
    } else if (ch === CHAR_GREATER_THAN) {
      angleDepth = Math.max(ZERO, angleDepth - ONE);
    } else if (ch === CHAR_OPEN_PAREN) {
      parenDepth += ONE;
    } else if (ch === CHAR_CLOSE_PAREN) {
      parenDepth = Math.max(ZERO, parenDepth - ONE);
    } else if (ch === CHAR_DOT && angleDepth === ZERO && parenDepth === ZERO) {
      lastDot = index;
    }
  }
  return lastDot;
}

function parseKotlinFunctionSignature(
  codeHeader: string,
): { readonly name: string; readonly receiver?: string } | null {
  const withoutAnnotations = stripLeadingAtAnnotations(codeHeader.trim(), false);
  const prefixMatch = KOTLIN_FUN_PREFIX_PATTERN.exec(withoutAnnotations);
  if (prefixMatch === null) {
    return null;
  }
  let remainder = withoutAnnotations.slice(prefixMatch[ZERO].length).trimStart();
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
    remainder = remainder.slice(afterGenerics).trimStart();
  }

  const paramOpenIdx = findKotlinParamOpenIndex(remainder);
  if (paramOpenIdx === NOT_FOUND_INDEX) {
    return null;
  }
  const beforeParams = remainder.slice(ZERO, paramOpenIdx).trim();
  if (beforeParams.length === ZERO) {
    return null;
  }

  const dotIdx = findLastTopLevelDot(beforeParams);
  if (dotIdx !== NOT_FOUND_INDEX) {
    const rawName = beforeParams.slice(dotIdx + ONE).trim();
    if (!KOTLIN_IDENTIFIER_PATTERN.test(rawName)) {
      return null;
    }
    const rawReceiver = stripBalancedGenerics(beforeParams.slice(ZERO, dotIdx))
      .replace(/\?+$/g, "")
      .trim();
    const receiverMatch = KOTLIN_RECEIVER_TYPE_PATTERN.exec(rawReceiver);
    const receiver = receiverMatch?.[ONE];
    return {
      name: unquoteBackticks(rawName),
      ...(receiver !== undefined ? { receiver } : {}),
    };
  }

  if (!KOTLIN_IDENTIFIER_PATTERN.test(beforeParams)) {
    return null;
  }
  return { name: unquoteBackticks(beforeParams) };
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

export function extractKotlinSymbols(stripped: StrippedSource): OutlineSymbol[] {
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
    const canDeclare = scopes.topLevel || isTypeContainer;

    let matchedSymbol: OutlineSymbol | null = null;
    let header: ExtractedHeader | undefined;
    let scopeParentName: string | undefined;

    if (canDeclare && trimmedCode.length > ZERO) {
      const declText = stripLeadingAtAnnotations(trimmedCode, false);
      if (declText.length > ZERO) {
        const parentName = isTypeContainer ? container?.name : undefined;
        const interfaceMatch = KOTLIN_INTERFACE_PATTERN.exec(declText);
        const enumMatch = interfaceMatch === null ? KOTLIN_ENUM_CLASS_PATTERN.exec(declText) : null;
        const classMatch =
          interfaceMatch === null && enumMatch === null
            ? KOTLIN_CLASS_PATTERN.exec(declText)
            : null;
        const companionMatch =
          interfaceMatch === null && enumMatch === null && classMatch === null
            ? KOTLIN_COMPANION_OBJECT_PATTERN.exec(declText)
            : null;
        const objectMatch =
          interfaceMatch === null &&
          enumMatch === null &&
          classMatch === null &&
          companionMatch === null
            ? KOTLIN_OBJECT_PATTERN.exec(declText)
            : null;
        const typealiasMatch =
          interfaceMatch === null &&
          enumMatch === null &&
          classMatch === null &&
          companionMatch === null &&
          objectMatch === null
            ? KOTLIN_TYPEALIAS_PATTERN.exec(declText)
            : null;

        if (interfaceMatch?.[ONE] !== undefined) {
          header = extractKotlinHeader(codeLines, noCommentLines, lineIdx, "type");
          matchedSymbol = {
            name: unquoteBackticks(interfaceMatch[ONE]),
            kind: "interface",
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
        } else if (enumMatch?.[ONE] !== undefined) {
          header = extractKotlinHeader(codeLines, noCommentLines, lineIdx, "type");
          matchedSymbol = {
            name: unquoteBackticks(enumMatch[ONE]),
            kind: "enum",
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
        } else if (classMatch?.[ONE] !== undefined) {
          header = extractKotlinHeader(codeLines, noCommentLines, lineIdx, "type");
          matchedSymbol = {
            name: unquoteBackticks(classMatch[ONE]),
            kind: "class",
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
        } else if (companionMatch !== null) {
          header = extractKotlinHeader(codeLines, noCommentLines, lineIdx, "type");
          const namedCompanion = companionMatch[ONE];
          const companionName =
            namedCompanion !== undefined
              ? unquoteBackticks(namedCompanion)
              : KOTLIN_COMPANION_DEFAULT_NAME;
          scopeParentName =
            namedCompanion !== undefined
              ? companionName
              : parentName !== undefined
                ? `${parentName}${CHAR_DOT}${KOTLIN_COMPANION_DEFAULT_NAME}`
                : KOTLIN_COMPANION_DEFAULT_NAME;
          matchedSymbol = {
            name: companionName,
            kind: "class",
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
        } else if (objectMatch?.[ONE] !== undefined) {
          header = extractKotlinHeader(codeLines, noCommentLines, lineIdx, "type");
          matchedSymbol = {
            name: unquoteBackticks(objectMatch[ONE]),
            kind: "class",
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
        } else if (typealiasMatch?.[ONE] !== undefined) {
          header = extractKotlinHeader(codeLines, noCommentLines, lineIdx, "typealias");
          matchedSymbol = {
            name: unquoteBackticks(typealiasMatch[ONE]),
            kind: "type",
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
        } else if (KOTLIN_FUN_PREFIX_PATTERN.test(declText)) {
          header = extractKotlinHeader(codeLines, noCommentLines, lineIdx, "function");
          const parsedFn = parseKotlinFunctionSignature(header.codeHeader);
          if (parsedFn !== null) {
            const effectiveParent = isTypeContainer ? parentName : parsedFn.receiver;
            matchedSymbol = {
              name: parsedFn.name,
              kind: isTypeContainer ? "method" : "function",
              signature: normalizeSignature(header.displayHeader),
              line: lineNumber,
              ...(effectiveParent !== undefined ? { parent: effectiveParent } : {}),
            };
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
      lineIdx = scopes.advance(lineIdx, matchedSymbol, header, scopeParentName);
    } else if (matchedSymbol !== null && header !== undefined && header.endLineIndex > lineIdx) {
      lineIdx = advanceHeaderWithoutBrace(scopes, lineIdx, header.endLineIndex);
    } else {
      lineIdx = scopes.advance(lineIdx, null);
    }
  }

  return symbols;
}
