import type { OutlineSymbol } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, ONE, ZERO } from "../../constants.js";
import { splitTextLines } from "../lineSplitter.js";
import {
  CHAR_BACKTICK,
  CHAR_HASH,
  CHAR_SPACE,
  MAX_MARKDOWN_HEADING_LEVEL,
  MAX_MARKDOWN_INDENT,
  MIN_MARKDOWN_FENCE_LENGTH,
} from "./constants.js";
import { normalizeSignature } from "./language.js";

interface OpenSection {
  readonly level: number;
  readonly symbol: OutlineSymbol;
}

function parseMarker(line: string) {
  const prefix = /^ *(?:#+|`+|~+)/.exec(line)?.[ZERO];
  if (!prefix) {
    return;
  }
  const run = prefix.trimStart();
  if (prefix.length - run.length > MAX_MARKDOWN_INDENT) {
    return;
  }
  return { run, rest: line.slice(prefix.length) };
}

export function extractMarkdownSymbols(content: string): readonly OutlineSymbol[] {
  const symbols: OutlineSymbol[] = [];
  const stack: OpenSection[] = [];
  let fence = "";
  let lastContentLine = ZERO;

  function closeSections(level: number, endLine: number): void {
    let top = stack.at(-ONE);
    while (top && top.level >= level) {
      top.symbol.endLine = endLine;
      stack.pop();
      top = stack.at(-ONE);
    }
  }

  for (const [index, raw] of splitTextLines(content).entries()) {
    const line = raw.trimEnd();
    if (!line) {
      continue;
    }
    const previousEnd = lastContentLine;
    lastContentLine = index + FIRST_LINE_NUMBER;
    const marker = parseMarker(line);
    if (!marker) {
      continue;
    }
    const { run, rest } = marker;
    if (fence) {
      if (run.startsWith(fence) && !rest) {
        fence = "";
      }
      continue;
    }
    if (!run.startsWith(CHAR_HASH)) {
      const invalidInfo = run.startsWith(CHAR_BACKTICK) && rest.includes(CHAR_BACKTICK);
      if (run.length >= MIN_MARKDOWN_FENCE_LENGTH && !invalidInfo) {
        fence = run;
      }
      continue;
    }

    const level = run.length;
    if (level > MAX_MARKDOWN_HEADING_LEVEL || (rest && !/^[ \t]/.test(rest))) {
      continue;
    }
    closeSections(level, previousEnd);
    const parent = stack.at(-ONE)?.symbol.name;
    const name = rest.replace(/[ \t]#+$/, "").trim().replace(/\s+/g, CHAR_SPACE);
    const symbol: OutlineSymbol = {
      name,
      kind: "section",
      signature: normalizeSignature(`${run} ${name}`),
      line: lastContentLine,
      ...(parent ? { parent } : {}),
    };
    symbols.push(symbol);
    stack.push({ level, symbol });
  }
  closeSections(ONE, lastContentLine);
  return symbols;
}
