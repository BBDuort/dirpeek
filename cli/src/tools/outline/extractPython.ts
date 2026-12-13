import type { OutlineSymbol, OutlineSymbolKind } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, ONE, ZERO } from "../../constants.js";
import {
  CHAR_CLOSE_BRACE,
  CHAR_CLOSE_BRACKET,
  CHAR_CLOSE_PAREN,
  CHAR_COLON,
  CHAR_OPEN_BRACE,
  CHAR_OPEN_BRACKET,
  CHAR_OPEN_PAREN,
  CHAR_SPACE,
  CHAR_TAB,
  MAX_HEADER_LOOKAHEAD_LINES,
  PYTHON_TAB_SPACES,
} from "./constants.js";
import { normalizeSignature } from "./language.js";
import type { StrippedSource } from "./stripper.js";

interface MutableOutlineSymbol {
  name: string;
  kind: OutlineSymbolKind;
  signature: string;
  line: number;
  endLine?: number;
  parent?: string;
}

interface PythonScope {
  readonly kind: "class" | "function";
  readonly name: string;
  readonly indent: number;
  readonly symbol: MutableOutlineSymbol;
}

const PYTHON_CLASS_PATTERN = /^class\s+([A-Za-z_]\w*)\b/;
const PYTHON_DEF_PATTERN = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/;

function measurePythonIndent(line: string): number {
  let indent = ZERO;
  for (let index = ZERO; index < line.length; index += ONE) {
    const ch = line[index];
    if (ch === CHAR_SPACE) {
      indent += ONE;
    } else if (ch === CHAR_TAB) {
      indent += PYTHON_TAB_SPACES;
    } else {
      break;
    }
  }
  return indent;
}

interface PythonHeaderResult {
  readonly signature: string;
  readonly headerEndLineIndex: number;
}

function extractPythonHeader(
  codeLines: readonly string[],
  noCommentLines: readonly string[],
  startIndex: number,
  requireClosedParen: boolean,
): PythonHeaderResult {
  const displayParts: string[] = [];
  const displayLimit = Math.min(
    codeLines.length - ONE,
    startIndex + MAX_HEADER_LOOKAHEAD_LINES,
  );
  let parenDepth = ZERO;
  let bracketDepth = ZERO;
  let braceDepth = ZERO;
  let sawOpenParen = false;

  for (let lineIdx = startIndex; lineIdx < codeLines.length; lineIdx += ONE) {
    const codeLine = codeLines[lineIdx] ?? "";
    const displayLine = noCommentLines[lineIdx] ?? "";

    for (let charIdx = ZERO; charIdx < codeLine.length; charIdx += ONE) {
      const ch = codeLine[charIdx];
      if (ch === CHAR_OPEN_PAREN) {
        parenDepth += ONE;
        sawOpenParen = true;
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
      } else if (
        ch === CHAR_COLON &&
        parenDepth === ZERO &&
        bracketDepth === ZERO &&
        braceDepth === ZERO &&
        (!requireClosedParen || sawOpenParen)
      ) {
        if (lineIdx <= displayLimit) {
          displayParts.push(displayLine.slice(ZERO, charIdx));
        }
        return {
          signature: normalizeSignature(displayParts.join(CHAR_SPACE)),
          headerEndLineIndex: lineIdx,
        };
      }
    }

    if (lineIdx <= displayLimit) {
      displayParts.push(displayLine);
    }

    if (
      lineIdx >= displayLimit &&
      parenDepth === ZERO &&
      bracketDepth === ZERO &&
      braceDepth === ZERO
    ) {
      return {
        signature: normalizeSignature(displayParts.join(CHAR_SPACE)),
        headerEndLineIndex: lineIdx,
      };
    }
  }

  return {
    signature: normalizeSignature(displayParts.join(CHAR_SPACE)),
    headerEndLineIndex: startIndex,
  };
}

export function extractPythonSymbols(stripped: StrippedSource): OutlineSymbol[] {
  const { codeLines, noCommentLines } = stripped;
  const symbols: MutableOutlineSymbol[] = [];
  const scopes: PythonScope[] = [];
  let lastNonEmptyLineNumber = ZERO;

  for (let lineIdx = ZERO; lineIdx < codeLines.length; lineIdx += ONE) {
    const codeLine = codeLines[lineIdx] ?? "";
    const trimmed = codeLine.trim();
    if (trimmed.length === ZERO) {
      continue;
    }

    const lineNumber = lineIdx + FIRST_LINE_NUMBER;
    const indent = measurePythonIndent(codeLine);

    while (scopes.length > ZERO) {
      const top = scopes[scopes.length - ONE];
      if (top !== undefined && indent <= top.indent) {
        if (lastNonEmptyLineNumber >= top.symbol.line) {
          top.symbol.endLine = lastNonEmptyLineNumber;
        }
        scopes.pop();
      } else {
        break;
      }
    }

    const enclosingScope = scopes[scopes.length - ONE];
    const classMatch = PYTHON_CLASS_PATTERN.exec(trimmed);
    const defMatch = classMatch === null ? PYTHON_DEF_PATTERN.exec(trimmed) : null;

    if (classMatch?.[ONE] !== undefined) {
      if (enclosingScope === undefined || enclosingScope.kind === "class") {
        const header = extractPythonHeader(codeLines, noCommentLines, lineIdx, false);
        const symbol: MutableOutlineSymbol = {
          name: classMatch[ONE],
          kind: "class",
          signature: header.signature,
          line: lineNumber,
          ...(enclosingScope?.kind === "class" ? { parent: enclosingScope.name } : {}),
        };
        symbols.push(symbol);
        scopes.push({
          kind: "class",
          name: classMatch[ONE],
          indent,
          symbol,
        });
        lineIdx = header.headerEndLineIndex;
        lastNonEmptyLineNumber = header.headerEndLineIndex + FIRST_LINE_NUMBER;
        continue;
      }
    } else if (defMatch?.[ONE] !== undefined) {
      if (enclosingScope === undefined) {
        const header = extractPythonHeader(codeLines, noCommentLines, lineIdx, true);
        const symbol: MutableOutlineSymbol = {
          name: defMatch[ONE],
          kind: "function",
          signature: header.signature,
          line: lineNumber,
        };
        symbols.push(symbol);
        scopes.push({
          kind: "function",
          name: defMatch[ONE],
          indent,
          symbol,
        });
        lineIdx = header.headerEndLineIndex;
        lastNonEmptyLineNumber = header.headerEndLineIndex + FIRST_LINE_NUMBER;
        continue;
      } else if (enclosingScope.kind === "class") {
        const header = extractPythonHeader(codeLines, noCommentLines, lineIdx, true);
        const symbol: MutableOutlineSymbol = {
          name: defMatch[ONE],
          kind: "method",
          signature: header.signature,
          line: lineNumber,
          parent: enclosingScope.name,
        };
        symbols.push(symbol);
        scopes.push({
          kind: "function",
          name: defMatch[ONE],
          indent,
          symbol,
        });
        lineIdx = header.headerEndLineIndex;
        lastNonEmptyLineNumber = header.headerEndLineIndex + FIRST_LINE_NUMBER;
        continue;
      }
    }

    lastNonEmptyLineNumber = lineNumber;
  }

  while (scopes.length > ZERO) {
    const top = scopes.pop();
    if (top !== undefined && lastNonEmptyLineNumber >= top.symbol.line) {
      top.symbol.endLine = lastNonEmptyLineNumber;
    }
  }

  return symbols;
}
