import type { OutlineSymbol, OutlineSymbolKind } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, ONE, ZERO } from "../../constants.js";
import { CHAR_CLOSE_PAREN, TWO } from "./constants.js";
import {
  type ExtractedHeader,
  extractHeaderBeforeStop,
  normalizeSignature,
} from "./language.js";
import { BraceScopes } from "./braceScopes.js";
import type { StrippedSource } from "./stripper.js";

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

export function extractGoSymbols(stripped: StrippedSource): OutlineSymbol[] {
  const { codeLines, noCommentLines } = stripped;
  const symbols: OutlineSymbol[] = [];
  const scopes = new BraceScopes(codeLines);
  let inTypeGroup = false;

  for (let lineIdx = ZERO; lineIdx < codeLines.length; lineIdx += ONE) {
    const codeLine = codeLines[lineIdx] ?? "";
    const trimmedCode = codeLine.trim();
    const lineNumber = lineIdx + FIRST_LINE_NUMBER;

    let matchedSymbol: OutlineSymbol | null = null;
    let header: ExtractedHeader | undefined;

    if (trimmedCode.length > ZERO && scopes.topLevel) {
      if (inTypeGroup) {
        if (trimmedCode === CHAR_CLOSE_PAREN) {
          inTypeGroup = false;
        } else {
          const entryMatch = GO_TYPE_GROUP_ENTRY_PATTERN.exec(trimmedCode);
          if (entryMatch?.[ONE] !== undefined && entryMatch[TWO] !== undefined) {
            const kind = classifyGoTypeKind(entryMatch[TWO].trim());
            const mode = kind === "type" ? "singleLine" : "declaration";
            header = extractHeaderBeforeStop(codeLines, noCommentLines, lineIdx, mode);
            matchedSymbol = {
              name: entryMatch[ONE],
              kind,
              signature: normalizeSignature(`type ${header.displayHeader}`),
              line: lineNumber,
            };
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
          header = extractHeaderBeforeStop(codeLines, noCommentLines, lineIdx, "goFunction");
          matchedSymbol = {
            name: methodMatch[TWO],
            kind: "method",
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
            parent: methodMatch[ONE],
          };
        } else if (funcMatch?.[ONE] !== undefined) {
          header = extractHeaderBeforeStop(codeLines, noCommentLines, lineIdx, "goFunction");
          matchedSymbol = {
            name: funcMatch[ONE],
            kind: "function",
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
          };
        } else if (typeGroupOpen) {
          inTypeGroup = true;
        } else if (typeMatch?.[ONE] !== undefined && typeMatch[TWO] !== undefined) {
          const kind = classifyGoTypeKind(typeMatch[TWO].trim());
          const mode = kind === "type" ? "singleLine" : "declaration";
          header = extractHeaderBeforeStop(codeLines, noCommentLines, lineIdx, mode);
          matchedSymbol = {
            name: typeMatch[ONE],
            kind,
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
          };
        }
      }
    }

    if (matchedSymbol !== null) {
      symbols.push(matchedSymbol);
    }
    lineIdx = scopes.advance(lineIdx, matchedSymbol, header);
  }

  return symbols;
}
