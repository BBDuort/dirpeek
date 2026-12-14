import { MAX_OUTLINE_IMPORTS_PER_FILE, type OutlineLanguage } from "@dirpeek/shared";
import { NEWLINE_CHAR, ONE, ZERO } from "../../constants.js";
import {
  CHAR_CLOSE_PAREN,
  CHAR_OPEN_PAREN,
  CHAR_SPACE,
  MAX_OUTLINE_IMPORT_CHARS,
  TWO,
} from "./constants.js";
import type { StrippedSource } from "./stripper.js";

function* scriptImports(code: string, text: string): Generator<string> {
  const quoted = /^\s*(?:"([^"\n]+)"|'([^'\n]+)')/;
  const requireCall = /^\s*\(\s*(?:"([^"\n]+)"|'([^'\n]+)')\s*\)/;
  let inDeclaration = false;
  for (const match of code.matchAll(/(?<![\w$.])(?:import|export|from|require)\b|;/g)) {
    const token = match[ZERO];
    if (token === ";") {
      inDeclaration = false;
      continue;
    }
    if (token === "import" || token === "export") {
      inDeclaration = true;
    }
    if (token === "export" || (token === "from" && !inDeclaration)) {
      continue;
    }
    const pattern = token === "require" ? requireCall : quoted;
    const target = pattern.exec(text.slice(match.index + token.length));
    if (target) {
      yield target[ONE] ?? target[TWO] ?? "";
      inDeclaration = false;
    }
  }
}

function* luauImports(code: string, text: string): Generator<string | null> {
  for (const match of code.matchAll(/\brequire\s*\(/g)) {
    const start = match.index + match[ZERO].length;
    let depth = ONE;
    const limit = Math.min(code.length, start + MAX_OUTLINE_IMPORT_CHARS + ONE);
    for (let index = start; index < limit; index += ONE) {
      if (code[index] === CHAR_OPEN_PAREN) {
        depth += ONE;
      } else if (code[index] === CHAR_CLOSE_PAREN) {
        depth -= ONE;
        if (depth === ZERO) {
          if (!/\bfunction\b/.test(code.slice(start, index))) {
            yield text.slice(start, index).trim().replace(/^(['"])(.*)\1$/, "$2");
          }
          break;
        }
      }
    }
    if (depth > ZERO && limit < code.length) {
      yield null;
    }
  }
}

function* goImports(code: string, text: string): Generator<string> {
  for (const match of code.matchAll(/\bimport\b(?:\s*\([^)]*\)|[^\n;]*)/g)) {
    const declaration = text.slice(match.index, match.index + match[ZERO].length);
    for (const path of declaration.matchAll(/"([^"\n]+)"|\x60([^\x60\n]+)\x60/g)) {
      yield path[ONE] ?? path[TWO] ?? "";
    }
  }
}

function* importTargets(source: StrippedSource, language: OutlineLanguage): Generator<string | null> {
  const { codeLines, noCommentLines } = source;
  const code = codeLines.join(NEWLINE_CHAR);
  switch (language) {
    case "javascript":
    case "typescript":
      yield* scriptImports(code, noCommentLines.join(NEWLINE_CHAR));
      return;
    case "luau":
      yield* luauImports(code, noCommentLines.join(NEWLINE_CHAR));
      return;
    case "go":
      yield* goImports(code, noCommentLines.join(NEWLINE_CHAR));
      return;
    case "rust":
      for (const match of code.matchAll(/\b(?:use\s+([:\w*{][\w:,{}\s*#]*)|mod\s+(\w+)\s*);/g)) {
        yield match[ONE] ?? match[TWO] ?? "";
      }
      return;
    case "python":
      for (const line of codeLines) {
        const from = /^\s*from\s+([\w.]+)\s+import\b/.exec(line);
        if (from?.[ONE]) {
          yield from[ONE];
        } else if (/^\s*import\s+/.test(line)) {
          const names = line.replace(/^\s*import\s+/, "").split(";", ONE)[ZERO] ?? "";
          for (const name of names.split(",")) {
            yield /^\s*([\w.]+)/.exec(name)?.[ONE] ?? "";
          }
        }
      }
      return;
    case "c":
    case "cpp":
      for (const [index, line] of codeLines.entries()) {
        if (/^\s*#\s*include\b/.test(line)) {
          const match = /^\s*#\s*include\s*(?:<([^>]+)>|"([^"]+)")/.exec(noCommentLines[index] ?? "");
          yield match?.[ONE] ?? match?.[TWO] ?? "";
        }
      }
  }
}

export function extractOutlineImports(
  source: StrippedSource,
  language: OutlineLanguage,
): { targets: string[]; truncated: boolean } {
  const targets = new Set<string>();
  let truncated = false;
  for (const raw of importTargets(source, language)) {
    if (raw === null) {
      truncated = true;
      continue;
    }
    const target = raw.trim().replace(/\s+/g, CHAR_SPACE);
    if (!target || targets.has(target)) {
      continue;
    }
    if (target.length > MAX_OUTLINE_IMPORT_CHARS) {
      truncated = true;
      continue;
    }
    if (targets.size === MAX_OUTLINE_IMPORTS_PER_FILE) {
      truncated = true;
      break;
    }
    targets.add(target);
  }
  return { targets: [...targets], truncated };
}
