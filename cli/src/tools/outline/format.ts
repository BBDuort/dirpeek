import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  MAX_OUTLINE_FILES,
  MAX_OUTLINE_SYMBOLS_PER_FILE,
  type OutlineLanguage,
  type OutlineSymbol,
  type OutlineToolOutput,
} from "@dirpeek/shared";
import { MIN_QUOTED_TOKEN_LENGTH, NEWLINE_CHAR, ONE, UTF8_ENCODING, ZERO } from "../../constants.js";
import {
  OUTLINE_HEADER_MARKER,
  OUTLINE_IMPORT_SEPARATOR,
  OUTLINE_IMPORTS_PREFIX,
  OUTLINE_LINE_PREFIX,
  OUTLINE_TRUNCATION_MARKER,
} from "./constants.js";

function serializedBytes(value: OutlineToolOutput | string): number {
  return Buffer.byteLength(JSON.stringify(value), UTF8_ENCODING);
}

const METADATA_BYTES = serializedBytes({
  outline: "",
  fileCount: MAX_OUTLINE_FILES,
  skippedFiles: Number.MAX_SAFE_INTEGER,
  truncated: false,
  byteLength: DEFAULT_RESPONSE_BYTE_BUDGET,
});

const REGEX_META_CHARS_PATTERN = /[.*+?^${}()|[\]\\]/g;

function formatSymbol(symbol: OutlineSymbol, language: OutlineLanguage): string {
  const { line, endLine, name, parent, kind } = symbol;
  const range = endLine && endLine !== line ? `${line}-${endLine}` : String(line);
  let signature = symbol.signature;
  if (kind === "method" && parent && language !== "go" && language !== "luau") {
    const qualified = `${parent}.${name}`;
    if (!signature.includes(`${parent}::${name}`)) {
      const escapedName = name.replace(REGEX_META_CHARS_PATTERN, "\\$&");
      const identifier = new RegExp(`(?<![\\w$])${escapedName}(?![\\w$])`);
      signature = signature.replace(identifier, () => qualified);
    }
    signature = `method ${signature}`;
  }
  return `${OUTLINE_LINE_PREFIX}${range} ${signature}`;
}

function textBytes(text: string): number {
  return serializedBytes(text) - MIN_QUOTED_TOKEN_LENGTH;
}

export class OutlineBuilder {
  private readonly sections: string[] = [];
  private remaining = DEFAULT_RESPONSE_BYTE_BUDGET - METADATA_BYTES;
  private truncated = false;

  get fileCount(): number {
    return this.sections.length;
  }

  append(
    path: string,
    language: OutlineLanguage,
    symbols: readonly OutlineSymbol[],
    imports?: { targets: readonly string[]; truncated: boolean },
  ): boolean {
    const marker = OUTLINE_HEADER_MARKER;
    const title = `${marker} ${path} [${language}]`;
    const capped = symbols.length > MAX_OUTLINE_SYMBOLS_PER_FILE || imports?.truncated === true;
    const header = `${title}${capped ? OUTLINE_TRUNCATION_MARKER : ""} ${marker}`;
    const lines = symbols.slice(ZERO, MAX_OUTLINE_SYMBOLS_PER_FILE).map((s) => formatSymbol(s, language));
    if (imports?.targets.length) {
      lines.unshift(OUTLINE_IMPORTS_PREFIX + imports.targets.join(OUTLINE_IMPORT_SEPARATOR));
    }

    const separator = this.fileCount ? NEWLINE_CHAR : "";
    const section = [header, ...lines].join(NEWLINE_CHAR);
    const bytes = textBytes(separator + section);
    if (bytes <= this.remaining) {
      this.sections.push(section);
      this.remaining -= bytes;
      this.truncated ||= capped;
      return true;
    }

    this.truncated = true;
    const partial = [`${title}${OUTLINE_TRUNCATION_MARKER} ${marker}`];
    let used = textBytes(separator + partial[ZERO]);
    for (const line of lines) {
      used += textBytes(NEWLINE_CHAR + line);
      if (used > this.remaining) {
        break;
      }
      partial.push(line);
    }
    if (partial.length > ONE) {
      this.sections.push(partial.join(NEWLINE_CHAR));
    }
    return false;
  }

  finish(skippedFiles: number, stopped: boolean): OutlineToolOutput {
    const output: OutlineToolOutput = {
      outline: this.sections.join(NEWLINE_CHAR),
      fileCount: this.fileCount,
      skippedFiles,
      truncated: this.truncated || stopped,
      byteLength: ZERO,
    };
    let bytes = serializedBytes(output);
    while (bytes !== output.byteLength) {
      output.byteLength = bytes;
      bytes = serializedBytes(output);
    }
    return output;
  }
}
