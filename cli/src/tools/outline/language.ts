import path from "node:path";
import type { OutlineLanguage } from "@dirpeek/shared";
import { ONE, ZERO } from "../../constants.js";
import {
  CHAR_CLOSE_BRACE,
  CHAR_CLOSE_PAREN,
  CHAR_OPEN_BRACE,
  CHAR_OPEN_PAREN,
  CHAR_SPACE,
  MAX_HEADER_LOOKAHEAD_LINES,
  MAX_OUTLINE_SIGNATURE_CHARS,
  NOT_FOUND_INDEX,
  OUTLINE_EXTENSION_TO_LANGUAGE,
  SIGNATURE_ELLIPSIS,
  TS_DECLARATION_SUFFIXES,
} from "./constants.js";

export interface ExtractedHeader {
  readonly codeHeader: string;
  readonly displayHeader: string;
  readonly endLineIndex: number;
  readonly stopChar: string;
}

export function isTypeScriptDeclarationFile(relativePosixPath: string): boolean {
  const lower = relativePosixPath.toLowerCase();
  return TS_DECLARATION_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

export function detectOutlineLanguage(relativePosixPath: string): OutlineLanguage | null {
  const ext = path.extname(relativePosixPath).toLowerCase();
  return OUTLINE_EXTENSION_TO_LANGUAGE.get(ext) ?? null;
}

export function normalizeSignature(raw: string): string {
  const collapsed = raw.replace(/\s+/g, CHAR_SPACE).trim();
  if (collapsed.length <= MAX_OUTLINE_SIGNATURE_CHARS) {
    return collapsed;
  }
  const sliceLen = MAX_OUTLINE_SIGNATURE_CHARS - SIGNATURE_ELLIPSIS.length;
  return `${collapsed.slice(ZERO, sliceLen).trimEnd()}${SIGNATURE_ELLIPSIS}`;
}

export function countBracesOnLine(line: string): { readonly opens: number; readonly closes: number } {
  let opens = ZERO;
  let closes = ZERO;
  for (let index = ZERO; index < line.length; index += ONE) {
    const ch = line[index];
    if (ch === CHAR_OPEN_BRACE) {
      opens += ONE;
    } else if (ch === CHAR_CLOSE_BRACE) {
      closes += ONE;
    }
  }
  return { opens, closes };
}

export function extractHeaderBeforeStop(
  codeLines: readonly string[],
  noCommentLines: readonly string[],
  startIndex: number,
  stopChars: string,
): ExtractedHeader {
  const codeParts: string[] = [];
  const displayParts: string[] = [];
  const maxIndex = Math.min(codeLines.length - ONE, startIndex + MAX_HEADER_LOOKAHEAD_LINES);
  let parenDepth = ZERO;

  for (let lineIdx = startIndex; lineIdx <= maxIndex; lineIdx += ONE) {
    const codeLine = codeLines[lineIdx] ?? "";
    const displayLine = noCommentLines[lineIdx] ?? "";

    let stopPos = NOT_FOUND_INDEX;
    let foundChar = "";
    for (let charIdx = ZERO; charIdx < codeLine.length; charIdx += ONE) {
      const ch = codeLine[charIdx];
      if (ch === CHAR_OPEN_PAREN) {
        parenDepth += ONE;
      } else if (ch === CHAR_CLOSE_PAREN) {
        parenDepth = Math.max(ZERO, parenDepth - ONE);
      } else if (parenDepth === ZERO && ch !== undefined && stopChars.includes(ch)) {
        stopPos = charIdx;
        foundChar = ch;
        break;
      }
    }

    if (stopPos !== NOT_FOUND_INDEX) {
      codeParts.push(codeLine.slice(ZERO, stopPos));
      displayParts.push(displayLine.slice(ZERO, stopPos));
      return {
        codeHeader: codeParts.join(CHAR_SPACE),
        displayHeader: displayParts.join(CHAR_SPACE),
        endLineIndex: lineIdx,
        stopChar: foundChar,
      };
    }

    codeParts.push(codeLine);
    displayParts.push(displayLine);
  }

  return {
    codeHeader: codeParts.join(CHAR_SPACE),
    displayHeader: displayParts.join(CHAR_SPACE),
    endLineIndex: maxIndex,
    stopChar: "",
  };
}
