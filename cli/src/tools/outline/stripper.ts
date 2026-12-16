import type { OutlineLanguage } from "@dirpeek/shared";
import { CARRIAGE_RETURN_CHAR, NEWLINE_CHAR, ONE, ZERO } from "../../constants.js";
import { splitTextLines } from "../lineSplitter.js";
import {
  CHAR_ASTERISK,
  CHAR_AT,
  CHAR_BACKSLASH,
  CHAR_BACKTICK,
  CHAR_BYTE_PREFIX,
  CHAR_CLOSE_BRACKET,
  CHAR_DASH,
  CHAR_DOLLAR,
  CHAR_DOUBLE_QUOTE,
  CHAR_EQUALS,
  CHAR_HASH,
  CHAR_LESS_THAN,
  CHAR_OPEN_BRACKET,
  CHAR_PLUS,
  CHAR_RAW_PREFIX,
  CHAR_SINGLE_QUOTE,
  CHAR_SLASH,
  CHAR_SPACE,
  NOT_FOUND_INDEX,
  REGEX_PRECEDING_KEYWORDS,
  REGEX_PRECEDING_PUNCTUATION,
  RUST_CHAR_LITERAL_MAX_SPAN,
  THREE,
  TRIPLE_DOUBLE_QUOTE,
  TRIPLE_SINGLE_QUOTE,
  TWO,
} from "./constants.js";

export interface StrippedSource {
  readonly codeLines: readonly string[];
  readonly noCommentLines: readonly string[];
}

const IDENTIFIER_START_PATTERN = /[A-Za-z_$]/;
const IDENTIFIER_CHAR_PATTERN = /[A-Za-z0-9_$]/;
const DIGIT_CHAR_PATTERN = /[0-9]/;
const REGEX_FLAG_CHAR_PATTERN = /[A-Za-z]/;
const WHITESPACE_CHAR_PATTERN = /\s/;

function isIdentifierChar(ch: string | undefined): boolean {
  return ch !== undefined && IDENTIFIER_CHAR_PATTERN.test(ch);
}

function findJsRegexLiteralEnd(text: string, startIndex: number): number {
  if (text[startIndex] !== CHAR_SLASH) {
    return NOT_FOUND_INDEX;
  }
  const next = text[startIndex + ONE];
  if (
    next === undefined ||
    next === CHAR_SLASH ||
    next === CHAR_ASTERISK ||
    next === NEWLINE_CHAR
  ) {
    return NOT_FOUND_INDEX;
  }
  if (startIndex > ZERO && text[startIndex - ONE] === CHAR_LESS_THAN) {
    return NOT_FOUND_INDEX;
  }

  let inCharClass = false;
  let cursor = startIndex + ONE;
  while (cursor < text.length) {
    const cur = text[cursor];
    if (cur === undefined || cur === NEWLINE_CHAR) {
      return NOT_FOUND_INDEX;
    }
    if (cur === CHAR_BACKSLASH) {
      const escaped = text[cursor + ONE];
      if (escaped === undefined || escaped === NEWLINE_CHAR) {
        return NOT_FOUND_INDEX;
      }
      cursor += TWO;
      continue;
    }
    if (cur === CHAR_OPEN_BRACKET && !inCharClass) {
      inCharClass = true;
      cursor += ONE;
      continue;
    }
    if (cur === CHAR_CLOSE_BRACKET && inCharClass) {
      inCharClass = false;
      cursor += ONE;
      continue;
    }
    if (cur === CHAR_SLASH && !inCharClass) {
      let endIdx = cursor;
      while (
        endIdx + ONE < text.length &&
        REGEX_FLAG_CHAR_PATTERN.test(text[endIdx + ONE] ?? "")
      ) {
        endIdx += ONE;
      }
      return endIdx;
    }
    cursor += ONE;
  }

  return NOT_FOUND_INDEX;
}

function pushMasked(
  codeChars: string[],
  noCommentChars: string[],
  ch: string,
  maskCode: boolean,
  maskNoComment: boolean,
): void {
  if (ch === NEWLINE_CHAR) {
    codeChars.push(NEWLINE_CHAR);
    noCommentChars.push(NEWLINE_CHAR);
    return;
  }
  codeChars.push(maskCode ? CHAR_SPACE : ch);
  noCommentChars.push(maskNoComment ? CHAR_SPACE : ch);
}

function findRustCharLiteralEnd(text: string, startIndex: number): number {
  const next = text[startIndex + ONE];
  if (next === undefined || next === NEWLINE_CHAR || next === CHAR_SINGLE_QUOTE) {
    return NOT_FOUND_INDEX;
  }
  if (next === CHAR_BACKSLASH) {
    const limit = Math.min(text.length, startIndex + RUST_CHAR_LITERAL_MAX_SPAN);
    for (let cursor = startIndex + THREE; cursor < limit; cursor += ONE) {
      const ch = text[cursor];
      if (ch === NEWLINE_CHAR) {
        return NOT_FOUND_INDEX;
      }
      if (ch === CHAR_SINGLE_QUOTE) {
        return cursor;
      }
    }
    return NOT_FOUND_INDEX;
  }
  if (text[startIndex + TWO] === CHAR_SINGLE_QUOTE) {
    return startIndex + TWO;
  }
  return NOT_FOUND_INDEX;
}

function matchRustRawStringOpen(
  text: string,
  startIndex: number,
): { readonly quoteIndex: number; readonly hashes: number } | null {
  if (text[startIndex] !== CHAR_RAW_PREFIX) {
    return null;
  }
  const prev = startIndex > ZERO ? text[startIndex - ONE] : undefined;
  const prevPrev = startIndex > ONE ? text[startIndex - TWO] : undefined;
  if (prev === CHAR_BYTE_PREFIX) {
    if (isIdentifierChar(prevPrev)) {
      return null;
    }
  } else if (isIdentifierChar(prev)) {
    return null;
  }
  let cursor = startIndex + ONE;
  let hashes = ZERO;
  while (text[cursor] === CHAR_HASH) {
    hashes += ONE;
    cursor += ONE;
  }
  if (text[cursor] !== CHAR_DOUBLE_QUOTE) {
    return null;
  }
  return { quoteIndex: cursor, hashes };
}

function consumeKotlinTripleQuotedString(
  text: string,
  startIndex: number,
  codeChars: string[],
  noCommentChars: string[],
): number {
  for (let k = ZERO; k < THREE; k += ONE) {
    pushMasked(codeChars, noCommentChars, text[startIndex + k] ?? "", true, false);
  }
  let cursor = startIndex + THREE;
  while (cursor < text.length) {
    if (text.startsWith(TRIPLE_DOUBLE_QUOTE, cursor)) {
      while (text[cursor + THREE] === CHAR_DOUBLE_QUOTE) {
        pushMasked(codeChars, noCommentChars, CHAR_DOUBLE_QUOTE, true, false);
        cursor += ONE;
      }
      for (let k = ZERO; k < THREE; k += ONE) {
        pushMasked(codeChars, noCommentChars, CHAR_DOUBLE_QUOTE, true, false);
      }
      return cursor + THREE;
    }
    pushMasked(codeChars, noCommentChars, text[cursor] ?? "", true, false);
    cursor += ONE;
  }
  return cursor;
}

function consumeJavaTextBlock(
  text: string,
  startIndex: number,
  codeChars: string[],
  noCommentChars: string[],
): number {
  for (let k = ZERO; k < THREE; k += ONE) {
    pushMasked(codeChars, noCommentChars, text[startIndex + k] ?? "", true, false);
  }
  let cursor = startIndex + THREE;
  while (cursor < text.length) {
    const cur = text[cursor] ?? "";
    if (cur === CHAR_BACKSLASH) {
      pushMasked(codeChars, noCommentChars, cur, true, false);
      cursor += ONE;
      if (cursor < text.length) {
        pushMasked(codeChars, noCommentChars, text[cursor] ?? "", true, false);
        cursor += ONE;
      }
      continue;
    }
    if (text.startsWith(TRIPLE_DOUBLE_QUOTE, cursor)) {
      for (let k = ZERO; k < THREE; k += ONE) {
        pushMasked(codeChars, noCommentChars, CHAR_DOUBLE_QUOTE, true, false);
      }
      return cursor + THREE;
    }
    pushMasked(codeChars, noCommentChars, cur, true, false);
    cursor += ONE;
  }
  return cursor;
}

function matchCSharpVerbatimStringOpen(text: string, startIndex: number): number {
  const ch = text[startIndex];
  const next = text[startIndex + ONE];
  const after = text[startIndex + TWO];
  if (ch === CHAR_AT && next === CHAR_DOUBLE_QUOTE) {
    return startIndex + ONE;
  }
  if (
    ((ch === CHAR_DOLLAR && next === CHAR_AT) || (ch === CHAR_AT && next === CHAR_DOLLAR)) &&
    after === CHAR_DOUBLE_QUOTE
  ) {
    return startIndex + TWO;
  }
  return NOT_FOUND_INDEX;
}

function consumeCSharpVerbatimString(
  text: string,
  startIndex: number,
  quoteIndex: number,
  codeChars: string[],
  noCommentChars: string[],
): number {
  for (let k = startIndex; k <= quoteIndex; k += ONE) {
    pushMasked(codeChars, noCommentChars, text[k] ?? "", true, false);
  }
  let cursor = quoteIndex + ONE;
  while (cursor < text.length) {
    const cur = text[cursor] ?? "";
    if (cur === CHAR_DOUBLE_QUOTE) {
      if (text[cursor + ONE] === CHAR_DOUBLE_QUOTE) {
        pushMasked(codeChars, noCommentChars, cur, true, false);
        pushMasked(codeChars, noCommentChars, CHAR_DOUBLE_QUOTE, true, false);
        cursor += TWO;
        continue;
      }
      pushMasked(codeChars, noCommentChars, cur, true, false);
      return cursor + ONE;
    }
    pushMasked(codeChars, noCommentChars, cur, true, false);
    cursor += ONE;
  }
  return cursor;
}

function matchCSharpRawStringOpen(
  text: string,
  startIndex: number,
): { readonly bodyStart: number; readonly quoteCount: number } | null {
  let cursor = startIndex;
  while (text[cursor] === CHAR_DOLLAR) {
    cursor += ONE;
  }
  const quoteStart = cursor;
  while (text[cursor] === CHAR_DOUBLE_QUOTE) {
    cursor += ONE;
  }
  const quoteCount = cursor - quoteStart;
  if (quoteCount < THREE) {
    return null;
  }
  return { bodyStart: cursor, quoteCount };
}

function consumeCSharpRawString(
  text: string,
  startIndex: number,
  bodyStart: number,
  quoteCount: number,
  codeChars: string[],
  noCommentChars: string[],
): number {
  for (let k = startIndex; k < bodyStart; k += ONE) {
    pushMasked(codeChars, noCommentChars, text[k] ?? "", true, false);
  }
  let cursor = bodyStart;
  while (cursor < text.length) {
    const cur = text[cursor] ?? "";
    if (cur === CHAR_DOUBLE_QUOTE) {
      let runEnd = cursor;
      while (text[runEnd] === CHAR_DOUBLE_QUOTE) {
        runEnd += ONE;
      }
      const runLength = runEnd - cursor;
      for (let k = cursor; k < runEnd; k += ONE) {
        pushMasked(codeChars, noCommentChars, CHAR_DOUBLE_QUOTE, true, false);
      }
      cursor = runEnd;
      if (runLength >= quoteCount) {
        return cursor;
      }
      continue;
    }
    pushMasked(codeChars, noCommentChars, cur, true, false);
    cursor += ONE;
  }
  return cursor;
}

function stripCStyleSource(text: string, language: OutlineLanguage): StrippedSource {
  const codeChars: string[] = [];
  const noCommentChars: string[] = [];
  const supportsBacktickString =
    language === "typescript" || language === "javascript" || language === "go";
  const supportsRegexLiteral =
    language === "typescript" || language === "javascript";
  const supportsNestedBlockComments = language === "rust" || language === "kotlin";
  const isRust = language === "rust";
  const isKotlin = language === "kotlin";
  const isJava = language === "java";
  const isCSharp = language === "csharp";
  let canStartRegex = true;

  let index = ZERO;
  while (index < text.length) {
    const ch = text[index] ?? "";
    const next = text[index + ONE];

    if (ch === CHAR_SLASH && next === CHAR_SLASH) {
      while (index < text.length && text[index] !== NEWLINE_CHAR) {
        pushMasked(codeChars, noCommentChars, text[index] ?? "", true, true);
        index += ONE;
      }
      continue;
    }

    if (ch === CHAR_SLASH && next === CHAR_ASTERISK) {
      pushMasked(codeChars, noCommentChars, ch, true, true);
      pushMasked(codeChars, noCommentChars, next, true, true);
      index += TWO;
      let depth = ONE;
      while (index < text.length && depth > ZERO) {
        const cur = text[index] ?? "";
        const peek = text[index + ONE];
        if (supportsNestedBlockComments && cur === CHAR_SLASH && peek === CHAR_ASTERISK) {
          pushMasked(codeChars, noCommentChars, cur, true, true);
          pushMasked(codeChars, noCommentChars, peek, true, true);
          index += TWO;
          depth += ONE;
          continue;
        }
        if (cur === CHAR_ASTERISK && peek === CHAR_SLASH) {
          pushMasked(codeChars, noCommentChars, cur, true, true);
          pushMasked(codeChars, noCommentChars, peek, true, true);
          index += TWO;
          depth -= ONE;
          continue;
        }
        pushMasked(codeChars, noCommentChars, cur, true, true);
        index += ONE;
      }
      continue;
    }

    if (supportsRegexLiteral && ch === CHAR_SLASH && canStartRegex) {
      const regexEnd = findJsRegexLiteralEnd(text, index);
      if (regexEnd !== NOT_FOUND_INDEX) {
        for (let k = index; k <= regexEnd; k += ONE) {
          pushMasked(codeChars, noCommentChars, text[k] ?? "", true, false);
        }
        index = regexEnd + ONE;
        canStartRegex = false;
        continue;
      }
    }

    if (isRust && ch === CHAR_RAW_PREFIX) {
      const rawOpen = matchRustRawStringOpen(text, index);
      if (rawOpen !== null) {
        for (let k = index; k <= rawOpen.quoteIndex; k += ONE) {
          pushMasked(codeChars, noCommentChars, text[k] ?? "", true, false);
        }
        index = rawOpen.quoteIndex + ONE;
        while (index < text.length) {
          const cur = text[index] ?? "";
          if (cur === CHAR_DOUBLE_QUOTE) {
            let matchedHashes = ZERO;
            while (
              matchedHashes < rawOpen.hashes &&
              text[index + ONE + matchedHashes] === CHAR_HASH
            ) {
              matchedHashes += ONE;
            }
            if (matchedHashes === rawOpen.hashes) {
              for (let k = ZERO; k <= rawOpen.hashes; k += ONE) {
                pushMasked(codeChars, noCommentChars, text[index + k] ?? "", true, false);
              }
              index += rawOpen.hashes + ONE;
              break;
            }
          }
          pushMasked(codeChars, noCommentChars, cur, true, false);
          index += ONE;
        }
        continue;
      }
    }

    if (isCSharp && (ch === CHAR_AT || ch === CHAR_DOLLAR)) {
      const verbatimQuote = matchCSharpVerbatimStringOpen(text, index);
      if (verbatimQuote !== NOT_FOUND_INDEX) {
        index = consumeCSharpVerbatimString(text, index, verbatimQuote, codeChars, noCommentChars);
        continue;
      }
      if (ch === CHAR_DOLLAR) {
        const rawOpen = matchCSharpRawStringOpen(text, index);
        if (rawOpen !== null) {
          index = consumeCSharpRawString(
            text,
            index,
            rawOpen.bodyStart,
            rawOpen.quoteCount,
            codeChars,
            noCommentChars,
          );
          continue;
        }
      }
    }

    if (ch === CHAR_DOUBLE_QUOTE) {
      if (isKotlin && text.startsWith(TRIPLE_DOUBLE_QUOTE, index)) {
        index = consumeKotlinTripleQuotedString(text, index, codeChars, noCommentChars);
        continue;
      }
      if (isJava && text.startsWith(TRIPLE_DOUBLE_QUOTE, index)) {
        index = consumeJavaTextBlock(text, index, codeChars, noCommentChars);
        continue;
      }
      if (isCSharp) {
        const rawOpen = matchCSharpRawStringOpen(text, index);
        if (rawOpen !== null) {
          index = consumeCSharpRawString(
            text,
            index,
            rawOpen.bodyStart,
            rawOpen.quoteCount,
            codeChars,
            noCommentChars,
          );
          continue;
        }
      }
      pushMasked(codeChars, noCommentChars, ch, true, false);
      index += ONE;
      while (index < text.length) {
        const cur = text[index] ?? "";
        pushMasked(codeChars, noCommentChars, cur, true, false);
        index += ONE;
        if (cur === CHAR_BACKSLASH && index < text.length) {
          pushMasked(codeChars, noCommentChars, text[index] ?? "", true, false);
          index += ONE;
          continue;
        }
        if (cur === CHAR_DOUBLE_QUOTE || cur === NEWLINE_CHAR) {
          break;
        }
      }
      canStartRegex = false;
      continue;
    }

    if (ch === CHAR_SINGLE_QUOTE) {
      if (isRust) {
        const endCharIdx = findRustCharLiteralEnd(text, index);
        if (endCharIdx === NOT_FOUND_INDEX) {
          pushMasked(codeChars, noCommentChars, ch, false, false);
          index += ONE;
          continue;
        }
        for (let k = index; k <= endCharIdx; k += ONE) {
          pushMasked(codeChars, noCommentChars, text[k] ?? "", true, false);
        }
        index = endCharIdx + ONE;
        continue;
      }
      pushMasked(codeChars, noCommentChars, ch, true, false);
      index += ONE;
      while (index < text.length) {
        const cur = text[index] ?? "";
        pushMasked(codeChars, noCommentChars, cur, true, false);
        index += ONE;
        if (cur === CHAR_BACKSLASH && index < text.length) {
          pushMasked(codeChars, noCommentChars, text[index] ?? "", true, false);
          index += ONE;
          continue;
        }
        if (cur === CHAR_SINGLE_QUOTE || cur === NEWLINE_CHAR) {
          break;
        }
      }
      canStartRegex = false;
      continue;
    }

    if (supportsBacktickString && ch === CHAR_BACKTICK) {
      pushMasked(codeChars, noCommentChars, ch, true, false);
      index += ONE;
      const allowBackslashEscape = language !== "go";
      while (index < text.length) {
        const cur = text[index] ?? "";
        pushMasked(codeChars, noCommentChars, cur, true, false);
        index += ONE;
        if (allowBackslashEscape && cur === CHAR_BACKSLASH && index < text.length) {
          pushMasked(codeChars, noCommentChars, text[index] ?? "", true, false);
          index += ONE;
          continue;
        }
        if (cur === CHAR_BACKTICK) {
          break;
        }
      }
      canStartRegex = false;
      continue;
    }

    if (supportsRegexLiteral) {
      if (IDENTIFIER_START_PATTERN.test(ch)) {
        const wordStart = index;
        while (index < text.length && isIdentifierChar(text[index])) {
          pushMasked(codeChars, noCommentChars, text[index] ?? "", false, false);
          index += ONE;
        }
        const word = text.slice(wordStart, index);
        canStartRegex = REGEX_PRECEDING_KEYWORDS.has(word);
        continue;
      }
      if (
        (ch === CHAR_PLUS && next === CHAR_PLUS) ||
        (ch === CHAR_DASH && next === CHAR_DASH)
      ) {
        pushMasked(codeChars, noCommentChars, ch, false, false);
        pushMasked(codeChars, noCommentChars, next, false, false);
        index += TWO;
        continue;
      }
      if (!WHITESPACE_CHAR_PATTERN.test(ch)) {
        if (DIGIT_CHAR_PATTERN.test(ch)) {
          canStartRegex = false;
        } else {
          canStartRegex = REGEX_PRECEDING_PUNCTUATION.has(ch);
        }
      }
    }

    pushMasked(codeChars, noCommentChars, ch, false, false);
    index += ONE;
  }

  return {
    codeLines: splitTextLines(codeChars.join("")),
    noCommentLines: splitTextLines(noCommentChars.join("")),
  };
}

function stripPythonSource(text: string): StrippedSource {
  const codeChars: string[] = [];
  const noCommentChars: string[] = [];

  let index = ZERO;
  while (index < text.length) {
    const ch = text[index] ?? "";

    if (ch === CHAR_HASH) {
      while (index < text.length && text[index] !== NEWLINE_CHAR) {
        pushMasked(codeChars, noCommentChars, text[index] ?? "", true, true);
        index += ONE;
      }
      continue;
    }

    const tripleSlice = text.slice(index, index + THREE);
    if (tripleSlice === TRIPLE_DOUBLE_QUOTE || tripleSlice === TRIPLE_SINGLE_QUOTE) {
      for (let k = ZERO; k < THREE; k += ONE) {
        pushMasked(codeChars, noCommentChars, text[index + k] ?? "", true, false);
      }
      index += THREE;
      while (index < text.length) {
        if (text.slice(index, index + THREE) === tripleSlice) {
          for (let k = ZERO; k < THREE; k += ONE) {
            pushMasked(codeChars, noCommentChars, text[index + k] ?? "", true, false);
          }
          index += THREE;
          break;
        }
        const cur = text[index] ?? "";
        pushMasked(codeChars, noCommentChars, cur, true, false);
        index += ONE;
        if (cur === CHAR_BACKSLASH && index < text.length) {
          pushMasked(codeChars, noCommentChars, text[index] ?? "", true, false);
          index += ONE;
        }
      }
      continue;
    }

    if (ch === CHAR_DOUBLE_QUOTE || ch === CHAR_SINGLE_QUOTE) {
      const quote = ch;
      pushMasked(codeChars, noCommentChars, ch, true, false);
      index += ONE;
      while (index < text.length) {
        const cur = text[index] ?? "";
        pushMasked(codeChars, noCommentChars, cur, true, false);
        index += ONE;
        if (cur === CHAR_BACKSLASH && index < text.length) {
          pushMasked(codeChars, noCommentChars, text[index] ?? "", true, false);
          index += ONE;
          continue;
        }
        if (cur === quote || cur === NEWLINE_CHAR) {
          break;
        }
      }
      continue;
    }

    pushMasked(codeChars, noCommentChars, ch, false, false);
    index += ONE;
  }

  return {
    codeLines: splitTextLines(codeChars.join("")),
    noCommentLines: splitTextLines(noCommentChars.join("")),
  };
}

function matchLuaLongBracketOpen(
  text: string,
  startIndex: number,
): { readonly equalsCount: number; readonly endIndex: number } | null {
  if (text[startIndex] !== CHAR_OPEN_BRACKET) {
    return null;
  }
  let cursor = startIndex + ONE;
  let equalsCount = ZERO;
  while (text[cursor] === CHAR_EQUALS) {
    equalsCount += ONE;
    cursor += ONE;
  }
  if (text[cursor] !== CHAR_OPEN_BRACKET) {
    return null;
  }
  return { equalsCount, endIndex: cursor };
}

function consumeLuaLongBracket(
  text: string,
  startIndex: number,
  equalsCount: number,
  codeChars: string[],
  noCommentChars: string[],
  maskNoComment: boolean,
): number {
  let index = startIndex;
  while (index < text.length) {
    const cur = text[index] ?? "";
    if (cur === CHAR_CLOSE_BRACKET) {
      let matched = ZERO;
      while (matched < equalsCount && text[index + ONE + matched] === CHAR_EQUALS) {
        matched += ONE;
      }
      if (matched === equalsCount && text[index + ONE + equalsCount] === CHAR_CLOSE_BRACKET) {
        const closeSpan = equalsCount + TWO;
        for (let k = ZERO; k < closeSpan; k += ONE) {
          pushMasked(codeChars, noCommentChars, text[index + k] ?? "", true, maskNoComment);
        }
        return index + closeSpan;
      }
    }
    pushMasked(codeChars, noCommentChars, cur, true, maskNoComment);
    index += ONE;
  }
  return index;
}

function stripLuauSource(text: string): StrippedSource {
  const codeChars: string[] = [];
  const noCommentChars: string[] = [];

  let index = ZERO;
  while (index < text.length) {
    const ch = text[index] ?? "";
    const next = text[index + ONE];

    if (ch === CHAR_DASH && next === CHAR_DASH) {
      const longOpen = matchLuaLongBracketOpen(text, index + TWO);
      if (longOpen !== null) {
        for (let k = index; k <= longOpen.endIndex; k += ONE) {
          pushMasked(codeChars, noCommentChars, text[k] ?? "", true, true);
        }
        index = consumeLuaLongBracket(
          text,
          longOpen.endIndex + ONE,
          longOpen.equalsCount,
          codeChars,
          noCommentChars,
          true,
        );
        continue;
      }
      while (index < text.length && text[index] !== NEWLINE_CHAR) {
        pushMasked(codeChars, noCommentChars, text[index] ?? "", true, true);
        index += ONE;
      }
      continue;
    }

    if (ch === CHAR_OPEN_BRACKET) {
      const longOpen = matchLuaLongBracketOpen(text, index);
      if (longOpen !== null) {
        for (let k = index; k <= longOpen.endIndex; k += ONE) {
          pushMasked(codeChars, noCommentChars, text[k] ?? "", true, false);
        }
        index = consumeLuaLongBracket(
          text,
          longOpen.endIndex + ONE,
          longOpen.equalsCount,
          codeChars,
          noCommentChars,
          false,
        );
        continue;
      }
    }

    if (ch === CHAR_DOUBLE_QUOTE || ch === CHAR_SINGLE_QUOTE || ch === CHAR_BACKTICK) {
      const quote = ch;
      pushMasked(codeChars, noCommentChars, ch, true, false);
      index += ONE;
      while (index < text.length) {
        const cur = text[index] ?? "";
        pushMasked(codeChars, noCommentChars, cur, true, false);
        index += ONE;
        if (cur === CHAR_BACKSLASH && index < text.length) {
          pushMasked(codeChars, noCommentChars, text[index] ?? "", true, false);
          index += ONE;
          continue;
        }
        if (cur === quote || (quote !== CHAR_BACKTICK && cur === NEWLINE_CHAR)) {
          break;
        }
      }
      continue;
    }

    pushMasked(codeChars, noCommentChars, ch, false, false);
    index += ONE;
  }

  return {
    codeLines: splitTextLines(codeChars.join("")),
    noCommentLines: splitTextLines(noCommentChars.join("")),
  };
}

export function stripSourceForOutline(
  content: string,
  language: OutlineLanguage,
): StrippedSource {
  const normalized = content.replaceAll(
    `${CARRIAGE_RETURN_CHAR}${NEWLINE_CHAR}`,
    NEWLINE_CHAR,
  );
  if (language === "python") {
    return stripPythonSource(normalized);
  }
  if (language === "luau") {
    return stripLuauSource(normalized);
  }
  return stripCStyleSource(normalized, language);
}
