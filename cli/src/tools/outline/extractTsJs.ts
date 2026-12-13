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
  countBracesOnLine,
  extractHeaderBeforeStop,
  normalizeSignature,
} from "./language.js";
import type { StrippedSource } from "./stripper.js";

interface MutableOutlineSymbol {
  name: string;
  kind: OutlineSymbolKind;
  signature: string;
  line: number;
  endLine?: number;
  parent?: string;
}

interface ContainerEntry {
  readonly kind: "class" | "namespace";
  readonly name: string;
  readonly bodyDepth: number;
}

interface OpenSymbolEntry {
  readonly symbol: MutableOutlineSymbol;
  readonly outerDepth: number;
}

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
  /^(?:(?:public|private|protected|static|readonly|override|abstract|async)\s+)*(?:(?:get|set)\s+)?\*?\s*(#?[A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/;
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

function extractArrowSignature(codeHeader: string, displayHeader: string): string | null {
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
    return normalizeSignature(displayHeader.slice(ZERO, arrowIndex + ARROW_TOKEN.length));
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
      return normalizeSignature(displayHeader.slice(ZERO, cursor + ARROW_TOKEN.length));
    }
  }

  return null;
}

function getActiveContainer(
  containers: readonly ContainerEntry[],
  braceDepth: number,
): ContainerEntry | undefined {
  for (let index = containers.length - ONE; index >= ZERO; index -= ONE) {
    const entry = containers[index];
    if (entry !== undefined && entry.bodyDepth === braceDepth) {
      return entry;
    }
  }
  return undefined;
}

export function extractTsJsSymbols(stripped: StrippedSource): OutlineSymbol[] {
  const { codeLines, noCommentLines } = stripped;
  const symbols: MutableOutlineSymbol[] = [];
  const containers: ContainerEntry[] = [];
  const openSymbols: OpenSymbolEntry[] = [];
  let pendingSymbol: OpenSymbolEntry | null = null;
  let pendingContainer: { readonly kind: "class" | "namespace"; readonly name: string; readonly outerDepth: number } | null = null;
  let braceDepth = ZERO;

  for (let lineIdx = ZERO; lineIdx < codeLines.length; lineIdx += ONE) {
    const codeLine = codeLines[lineIdx] ?? "";
    const trimmedCode = codeLine.trim();
    const depthBeforeLine = braceDepth;
    const activeContainer = getActiveContainer(containers, depthBeforeLine);
    const isTopLevelOrNamespace =
      depthBeforeLine === ZERO || activeContainer?.kind === "namespace";
    const isClassBody = activeContainer?.kind === "class";

    let matchedSymbol: MutableOutlineSymbol | null = null;
    let matchedContainerKind: "class" | "namespace" | null = null;
    let matchedBlockCapable = false;

    if (trimmedCode.length > ZERO && isTopLevelOrNamespace) {
      const parentName =
        activeContainer?.kind === "namespace" ? activeContainer.name : undefined;

      const fnMatch = FUNCTION_PATTERN.exec(trimmedCode);
      const classMatch = fnMatch === null ? CLASS_PATTERN.exec(trimmedCode) : null;
      const ifaceMatch =
        fnMatch === null && classMatch === null ? INTERFACE_PATTERN.exec(trimmedCode) : null;
      const typeMatch =
        fnMatch === null && classMatch === null && ifaceMatch === null
          ? TYPE_PATTERN.exec(trimmedCode)
          : null;
      const enumMatch =
        fnMatch === null && classMatch === null && ifaceMatch === null && typeMatch === null
          ? ENUM_PATTERN.exec(trimmedCode)
          : null;
      const nsMatch =
        fnMatch === null &&
        classMatch === null &&
        ifaceMatch === null &&
        typeMatch === null &&
        enumMatch === null
          ? NAMESPACE_PATTERN.exec(trimmedCode)
          : null;
      const varMatch =
        fnMatch === null &&
        classMatch === null &&
        ifaceMatch === null &&
        typeMatch === null &&
        enumMatch === null &&
        nsMatch === null
          ? VAR_DECL_PATTERN.exec(trimmedCode)
          : null;

      if (fnMatch?.[ONE] !== undefined) {
        const header = extractHeaderBeforeStop(
          codeLines,
          noCommentLines,
          lineIdx,
          `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
        );
        matchedSymbol = {
          name: fnMatch[ONE],
          kind: "function",
          signature: normalizeSignature(header.displayHeader),
          line: lineIdx + FIRST_LINE_NUMBER,
          ...(parentName !== undefined ? { parent: parentName } : {}),
        };
        matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
      } else if (classMatch?.[ONE] !== undefined) {
        const header = extractHeaderBeforeStop(
          codeLines,
          noCommentLines,
          lineIdx,
          `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
        );
        matchedSymbol = {
          name: classMatch[ONE],
          kind: "class",
          signature: normalizeSignature(header.displayHeader),
          line: lineIdx + FIRST_LINE_NUMBER,
          ...(parentName !== undefined ? { parent: parentName } : {}),
        };
        matchedContainerKind = "class";
        matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
      } else if (ifaceMatch?.[ONE] !== undefined) {
        const header = extractHeaderBeforeStop(
          codeLines,
          noCommentLines,
          lineIdx,
          `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
        );
        matchedSymbol = {
          name: ifaceMatch[ONE],
          kind: "interface",
          signature: normalizeSignature(header.displayHeader),
          line: lineIdx + FIRST_LINE_NUMBER,
          ...(parentName !== undefined ? { parent: parentName } : {}),
        };
        matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
      } else if (typeMatch?.[ONE] !== undefined) {
        const header = extractHeaderBeforeStop(
          codeLines,
          noCommentLines,
          lineIdx,
          `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
        );
        matchedSymbol = {
          name: typeMatch[ONE],
          kind: "type",
          signature: normalizeSignature(header.displayHeader),
          line: lineIdx + FIRST_LINE_NUMBER,
          ...(parentName !== undefined ? { parent: parentName } : {}),
        };
        matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
      } else if (enumMatch?.[ONE] !== undefined) {
        const header = extractHeaderBeforeStop(
          codeLines,
          noCommentLines,
          lineIdx,
          `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
        );
        matchedSymbol = {
          name: enumMatch[ONE],
          kind: "enum",
          signature: normalizeSignature(header.displayHeader),
          line: lineIdx + FIRST_LINE_NUMBER,
          ...(parentName !== undefined ? { parent: parentName } : {}),
        };
        matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
      } else if (nsMatch?.[ONE] !== undefined) {
        const header = extractHeaderBeforeStop(
          codeLines,
          noCommentLines,
          lineIdx,
          `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
        );
        matchedSymbol = {
          name: nsMatch[ONE],
          kind: "namespace",
          signature: normalizeSignature(header.displayHeader),
          line: lineIdx + FIRST_LINE_NUMBER,
          ...(parentName !== undefined ? { parent: parentName } : {}),
        };
        matchedContainerKind = "namespace";
        matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
      } else if (varMatch?.[ONE] !== undefined) {
        const header = extractHeaderBeforeStop(
          codeLines,
          noCommentLines,
          lineIdx,
          `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
        );
        const arrowSig = extractArrowSignature(header.codeHeader, header.displayHeader);
        if (arrowSig !== null) {
          matchedSymbol = {
            name: varMatch[ONE],
            kind: "function",
            signature: arrowSig,
            line: lineIdx + FIRST_LINE_NUMBER,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
          matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
        } else if (isDirectAssignedFunctionExpression(header.codeHeader)) {
          matchedSymbol = {
            name: varMatch[ONE],
            kind: "function",
            signature: normalizeSignature(header.displayHeader),
            line: lineIdx + FIRST_LINE_NUMBER,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
          matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
        }
      }
    } else if (trimmedCode.length > ZERO && isClassBody && activeContainer !== undefined) {
      const methodMatch = CLASS_METHOD_PATTERN.exec(trimmedCode);
      if (methodMatch?.[ONE] !== undefined && !TS_JS_CONTROL_KEYWORDS.has(methodMatch[ONE])) {
        const header = extractHeaderBeforeStop(
          codeLines,
          noCommentLines,
          lineIdx,
          `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
        );
        matchedSymbol = {
          name: methodMatch[ONE],
          kind: "method",
          signature: normalizeSignature(header.displayHeader),
          line: lineIdx + FIRST_LINE_NUMBER,
          parent: activeContainer.name,
        };
        matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
      } else {
        const fieldMatch = CLASS_FIELD_PATTERN.exec(trimmedCode);
        if (fieldMatch?.[ONE] !== undefined && !TS_JS_CONTROL_KEYWORDS.has(fieldMatch[ONE])) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          const arrowSig = extractArrowSignature(header.codeHeader, header.displayHeader);
          if (arrowSig !== null) {
            matchedSymbol = {
              name: fieldMatch[ONE],
              kind: "method",
              signature: arrowSig,
              line: lineIdx + FIRST_LINE_NUMBER,
              parent: activeContainer.name,
            };
            matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
          }
        }
      }
    }

    if (matchedSymbol !== null) {
      symbols.push(matchedSymbol);
      if (matchedBlockCapable) {
        pendingSymbol = { symbol: matchedSymbol, outerDepth: depthBeforeLine };
      }
      if (matchedContainerKind !== null && matchedBlockCapable) {
        pendingContainer = {
          kind: matchedContainerKind,
          name: matchedSymbol.name,
          outerDepth: depthBeforeLine,
        };
      }
    }

    const { opens, closes } = countBracesOnLine(codeLine);
    if (opens > ZERO) {
      if (pendingSymbol !== null && depthBeforeLine <= pendingSymbol.outerDepth) {
        if (depthBeforeLine + opens - closes <= pendingSymbol.outerDepth) {
          pendingSymbol.symbol.endLine = lineIdx + FIRST_LINE_NUMBER;
        } else {
          openSymbols.push(pendingSymbol);
        }
        pendingSymbol = null;
      }
      if (pendingContainer !== null && depthBeforeLine <= pendingContainer.outerDepth) {
        if (depthBeforeLine + opens - closes > pendingContainer.outerDepth) {
          containers.push({
            kind: pendingContainer.kind,
            name: pendingContainer.name,
            bodyDepth: pendingContainer.outerDepth + ONE,
          });
        }
        pendingContainer = null;
      }
    } else if (trimmedCode.includes(CHAR_SEMICOLON)) {
      pendingSymbol = null;
      pendingContainer = null;
    }

    braceDepth = Math.max(ZERO, braceDepth + opens - closes);

    while (openSymbols.length > ZERO) {
      const top = openSymbols[openSymbols.length - ONE];
      if (top !== undefined && braceDepth <= top.outerDepth) {
        top.symbol.endLine = lineIdx + FIRST_LINE_NUMBER;
        openSymbols.pop();
      } else {
        break;
      }
    }

    while (containers.length > ZERO) {
      const top = containers[containers.length - ONE];
      if (top !== undefined && braceDepth < top.bodyDepth) {
        containers.pop();
      } else {
        break;
      }
    }
  }

  return symbols;
}
