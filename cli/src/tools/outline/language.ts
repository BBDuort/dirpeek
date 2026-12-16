import path from "node:path";
import type { OutlineLanguage } from "@dirpeek/shared";
import { NEWLINE_CHAR, ONE, ZERO } from "../../constants.js";
import {
  CHAR_AMPERSAND,
  CHAR_AT,
  CHAR_CLOSE_BRACKET,
  CHAR_CLOSE_BRACE,
  CHAR_COLON,
  CHAR_DASH,
  CHAR_DOT,
  CHAR_EQUALS,
  CHAR_GREATER_THAN,
  CHAR_LESS_THAN,
  CHAR_OPEN_BRACKET,
  CHAR_PIPE,
  CHAR_SEMICOLON,
  CHAR_CLOSE_PAREN,
  CHAR_OPEN_BRACE,
  CHAR_OPEN_PAREN,
  CHAR_SPACE,
  JAVA_ANNOTATION_INTERFACE_KEYWORD,
  MAX_HEADER_LOOKAHEAD_LINES,
  MAX_NESTED_HEADER_LINES,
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
  readonly stopColumn: number;
}

const TS_DECLARATION_START =
  /^\s*(?:export|declare|async\s+function|function|class|interface|type|enum|namespace|const|let|var)\s+/;
const IDENTIFIER_SEGMENT_PATTERN = /^[A-Za-z_$][\w$]*/;
const WHITESPACE_CHAR_PATTERN = /\s/;

export function consumeBalancedDelimited(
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
      if (
        closeChar === CHAR_GREATER_THAN &&
        index > ZERO &&
        (text[index - ONE] === CHAR_EQUALS || text[index - ONE] === CHAR_DASH)
      ) {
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

export function stripLeadingAtAnnotations(
  text: string,
  preserveAtInterface: boolean,
): string {
  let cursor = ZERO;
  while (cursor < text.length) {
    while (cursor < text.length && WHITESPACE_CHAR_PATTERN.test(text[cursor] ?? "")) {
      cursor += ONE;
    }
    if (text[cursor] !== CHAR_AT) {
      break;
    }
    const nameMatch = IDENTIFIER_SEGMENT_PATTERN.exec(text.slice(cursor + ONE));
    if (nameMatch === null) {
      break;
    }
    const firstName = nameMatch[ZERO];
    let next = cursor + ONE + firstName.length;
    if (
      preserveAtInterface &&
      firstName === JAVA_ANNOTATION_INTERFACE_KEYWORD &&
      text[next] !== CHAR_COLON &&
      text[next] !== CHAR_DOT
    ) {
      break;
    }
    if (text[next] === CHAR_COLON) {
      const targetMatch = IDENTIFIER_SEGMENT_PATTERN.exec(text.slice(next + ONE));
      if (targetMatch === null) {
        break;
      }
      next += ONE + targetMatch[ZERO].length;
    }
    while (text[next] === CHAR_DOT) {
      const segmentMatch = IDENTIFIER_SEGMENT_PATTERN.exec(text.slice(next + ONE));
      if (segmentMatch === null) {
        break;
      }
      next += ONE + segmentMatch[ZERO].length;
    }
    while (next < text.length && WHITESPACE_CHAR_PATTERN.test(text[next] ?? "")) {
      next += ONE;
    }
    if (text[next] === CHAR_LESS_THAN) {
      const afterAngle = consumeBalancedDelimited(text, next, CHAR_LESS_THAN, CHAR_GREATER_THAN);
      if (afterAngle === NOT_FOUND_INDEX) {
        return "";
      }
      next = afterAngle;
      while (next < text.length && WHITESPACE_CHAR_PATTERN.test(text[next] ?? "")) {
        next += ONE;
      }
    }
    if (text[next] === CHAR_OPEN_PAREN) {
      const afterParen = consumeBalancedDelimited(text, next, CHAR_OPEN_PAREN, CHAR_CLOSE_PAREN);
      if (afterParen === NOT_FOUND_INDEX) {
        return "";
      }
      next = afterParen;
    }
    cursor = next;
  }
  return text.slice(cursor).trimStart();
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
  const collapsed = raw
    .replace(/\(\n[ \t]*/g, CHAR_OPEN_PAREN)
    .replace(/,?\n[ \t]*\)/g, CHAR_CLOSE_PAREN)
    .replace(/\s+/g, CHAR_SPACE)
    .trim();
  if (collapsed.length <= MAX_OUTLINE_SIGNATURE_CHARS) {
    return collapsed;
  }
  const sliceLen = MAX_OUTLINE_SIGNATURE_CHARS - SIGNATURE_ELLIPSIS.length;
  return `${collapsed.slice(ZERO, sliceLen).trimEnd()}${SIGNATURE_ELLIPSIS}`;
}

export function extractHeaderBeforeStop(
  codeLines: readonly string[],
  noCommentLines: readonly string[],
  startIndex: number,
  mode: "declaration" | "ts" | "goFunction" | "singleLine" | "alias" = "declaration",
): ExtractedHeader {
  const codeParts: string[] = [];
  const displayParts: string[] = [];
  const closing: string[] = [];
  const limit = startIndex + (mode === "singleLine" ? ZERO : MAX_HEADER_LOOKAHEAD_LINES);
  const end = Math.min(startIndex + MAX_NESTED_HEADER_LINES, codeLines.length);
  let previous = "";
  let returnType = false;
  let lineIdx = startIndex;

  for (; lineIdx < end; lineIdx += ONE) {
    const code = codeLines[lineIdx] ?? "";
    const display = noCommentLines[lineIdx] ?? "";
    if (
      mode === "ts" &&
      lineIdx > startIndex &&
      closing.length === ZERO &&
      previous !== CHAR_EQUALS &&
      TS_DECLARATION_START.test(code)
    ) {
      break;
    }
    for (let column = ZERO; column < code.length; column += ONE) {
      const ch = code[column];
      if (ch === undefined || /\s/.test(ch)) {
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
      } else if (
        expected === undefined &&
        mode === "ts" &&
        ch === CHAR_COLON &&
        previous === CHAR_CLOSE_PAREN
      ) {
        returnType = true;
      } else if (ch === CHAR_OPEN_BRACE || ch === CHAR_SEMICOLON) {
        const inlineType = returnType &&
          (previous === CHAR_COLON || previous === CHAR_AMPERSAND || previous === CHAR_PIPE);
        const goType = mode === "goFunction" &&
          /\b(?:struct|interface)\s*$/.test(code.slice(ZERO, column));
        const terminator = ch === CHAR_SEMICOLON &&
          (expected === undefined || expected === CHAR_GREATER_THAN);
        const body = ch === CHAR_OPEN_BRACE && expected === undefined &&
          mode !== "alias" && !inlineType && !goType;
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
    const awaitingBody = previous === CHAR_CLOSE_PAREN || previous === CHAR_CLOSE_BRACE ||
      previous === CHAR_GREATER_THAN || previous === CHAR_COLON;
    if (mode === "singleLine" || (lineIdx >= limit && closing.length === ZERO && !awaitingBody)) {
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
