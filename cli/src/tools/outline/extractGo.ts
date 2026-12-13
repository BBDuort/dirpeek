import type { OutlineSymbol, OutlineSymbolKind } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, ONE, ZERO } from "../../constants.js";
import {
  CHAR_CLOSE_PAREN,
  CHAR_OPEN_BRACE,
  CHAR_OPEN_PAREN,
  TWO,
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

interface OpenSymbolEntry {
  readonly symbol: MutableOutlineSymbol;
  readonly outerDepth: number;
}

const GO_METHOD_PATTERN =
  /^func\s*\(\s*(?:[A-Za-z_]\w*\s+)?\*?([A-Za-z_]\w*)(?:\[[^\]]*\])?\s*\)\s*([A-Za-z_]\w*)\s*\(/;
const GO_FUNC_PATTERN = /^func\s+([A-Za-z_]\w*)(?:\[[^\]]*\])?\s*\(/;
const GO_TYPE_GROUP_OPEN_PATTERN = /^type\s*\($/;
const GO_TYPE_DECL_PATTERN = /^type\s+([A-Za-z_]\w*)(?:\[[^\]]*\])?\s+(.+)$/;
const GO_TYPE_GROUP_ENTRY_PATTERN = /^([A-Za-z_]\w*)(?:\[[^\]]*\])?\s+(.+)$/;
const GO_STRUCT_PREFIX_PATTERN = /^struct\b/;
const GO_INTERFACE_PREFIX_PATTERN = /^interface\b/;

function classifyGoTypeKind(typeBody: string): OutlineSymbolKind {
  if (GO_STRUCT_PREFIX_PATTERN.test(typeBody)) {
    return "struct";
  }
  if (GO_INTERFACE_PREFIX_PATTERN.test(typeBody)) {
    return "interface";
  }
  return "type";
}

function extractGoSingleLineTypeHeader(
  codeLine: string,
  displayLine: string,
): { readonly displayHeader: string; readonly hasOpenBrace: boolean } {
  let parenDepth = ZERO;
  for (let index = ZERO; index < codeLine.length; index += ONE) {
    const ch = codeLine[index];
    if (ch === CHAR_OPEN_PAREN) {
      parenDepth += ONE;
    } else if (ch === CHAR_CLOSE_PAREN) {
      parenDepth = Math.max(ZERO, parenDepth - ONE);
    } else if (ch === CHAR_OPEN_BRACE && parenDepth === ZERO) {
      return {
        displayHeader: displayLine.slice(ZERO, index),
        hasOpenBrace: true,
      };
    }
  }
  return {
    displayHeader: displayLine,
    hasOpenBrace: false,
  };
}

export function extractGoSymbols(stripped: StrippedSource): OutlineSymbol[] {
  const { codeLines, noCommentLines } = stripped;
  const symbols: MutableOutlineSymbol[] = [];
  const openSymbols: OpenSymbolEntry[] = [];
  let pendingSymbol: OpenSymbolEntry | null = null;
  let braceDepth = ZERO;
  let inTypeGroup = false;

  for (let lineIdx = ZERO; lineIdx < codeLines.length; lineIdx += ONE) {
    const codeLine = codeLines[lineIdx] ?? "";
    const trimmedCode = codeLine.trim();
    const depthBeforeLine = braceDepth;
    const lineNumber = lineIdx + FIRST_LINE_NUMBER;

    let matchedSymbol: MutableOutlineSymbol | null = null;
    let matchedBlockCapable = false;

    if (trimmedCode.length > ZERO && depthBeforeLine === ZERO) {
      if (inTypeGroup) {
        if (trimmedCode === CHAR_CLOSE_PAREN) {
          inTypeGroup = false;
        } else {
          const entryMatch = GO_TYPE_GROUP_ENTRY_PATTERN.exec(trimmedCode);
          if (entryMatch?.[ONE] !== undefined && entryMatch[TWO] !== undefined) {
            const kind = classifyGoTypeKind(entryMatch[TWO].trim());
            if (kind === "type") {
              const singleLine = extractGoSingleLineTypeHeader(
                codeLine,
                noCommentLines[lineIdx] ?? "",
              );
              matchedSymbol = {
                name: entryMatch[ONE],
                kind,
                signature: normalizeSignature(`type ${singleLine.displayHeader}`),
                line: lineNumber,
              };
              matchedBlockCapable = singleLine.hasOpenBrace;
            } else {
              const header = extractHeaderBeforeStop(
                codeLines,
                noCommentLines,
                lineIdx,
                CHAR_OPEN_BRACE,
              );
              matchedSymbol = {
                name: entryMatch[ONE],
                kind,
                signature: normalizeSignature(`type ${header.displayHeader}`),
                line: lineNumber,
              };
              matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
            }
          }
        }
      } else {
        const methodMatch = GO_METHOD_PATTERN.exec(trimmedCode);
        const funcMatch = methodMatch === null ? GO_FUNC_PATTERN.exec(trimmedCode) : null;
        const typeGroupOpen =
          methodMatch === null && funcMatch === null
            ? GO_TYPE_GROUP_OPEN_PATTERN.test(trimmedCode)
            : false;
        const typeMatch =
          methodMatch === null && funcMatch === null && !typeGroupOpen
            ? GO_TYPE_DECL_PATTERN.exec(trimmedCode)
            : null;

        if (methodMatch?.[ONE] !== undefined && methodMatch[TWO] !== undefined) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            CHAR_OPEN_BRACE,
          );
          matchedSymbol = {
            name: methodMatch[TWO],
            kind: "method",
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
            parent: methodMatch[ONE],
          };
          matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
        } else if (funcMatch?.[ONE] !== undefined) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            CHAR_OPEN_BRACE,
          );
          matchedSymbol = {
            name: funcMatch[ONE],
            kind: "function",
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
          };
          matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
        } else if (typeGroupOpen) {
          inTypeGroup = true;
        } else if (typeMatch?.[ONE] !== undefined && typeMatch[TWO] !== undefined) {
          const kind = classifyGoTypeKind(typeMatch[TWO].trim());
          if (kind === "type") {
            const singleLine = extractGoSingleLineTypeHeader(
              codeLine,
              noCommentLines[lineIdx] ?? "",
            );
            matchedSymbol = {
              name: typeMatch[ONE],
              kind,
              signature: normalizeSignature(singleLine.displayHeader),
              line: lineNumber,
            };
            matchedBlockCapable = singleLine.hasOpenBrace;
          } else {
            const header = extractHeaderBeforeStop(
              codeLines,
              noCommentLines,
              lineIdx,
              CHAR_OPEN_BRACE,
            );
            matchedSymbol = {
              name: typeMatch[ONE],
              kind,
              signature: normalizeSignature(header.displayHeader),
              line: lineNumber,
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
    }

    const { opens, closes } = countBracesOnLine(codeLine);
    if (opens > ZERO && pendingSymbol !== null && depthBeforeLine <= pendingSymbol.outerDepth) {
      if (depthBeforeLine + opens - closes <= pendingSymbol.outerDepth) {
        pendingSymbol.symbol.endLine = lineNumber;
      } else {
        openSymbols.push(pendingSymbol);
      }
      pendingSymbol = null;
    }

    braceDepth = Math.max(ZERO, braceDepth + opens - closes);

    while (openSymbols.length > ZERO) {
      const top = openSymbols[openSymbols.length - ONE];
      if (top !== undefined && braceDepth <= top.outerDepth) {
        top.symbol.endLine = lineNumber;
        openSymbols.pop();
      } else {
        break;
      }
    }
  }

  return symbols;
}
