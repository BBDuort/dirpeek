import { DEFAULT_RESPONSE_BYTE_BUDGET } from "@dirpeek/shared";
import { MIN_QUOTED_TOKEN_LENGTH, NEWLINE_CHAR, ZERO } from "../constants.js";
import { MAX_ENCODED_TEXT_BYTES, TRUNCATED } from "./constants.js";

function encodedBytes(text: string): number {
  return Buffer.byteLength(JSON.stringify(text));
}

export function joinBlocks(...blocks: string[]): string {
  let text = "";
  for (const block of blocks) {
    if (block) {
      if (text && !text.endsWith(NEWLINE_CHAR)) {
        text += NEWLINE_CHAR;
      }
      text += block;
    }
  }
  return text;
}

export function boundedLines(
  body: string,
  truncated: boolean,
  header = "",
  footer = "",
  budget = DEFAULT_RESPONSE_BYTE_BUDGET,
): string {
  const text = joinBlocks(header, body, footer, truncated ? TRUNCATED : "");
  if (Buffer.byteLength(text) <= budget && encodedBytes(text) <= MAX_ENCODED_TEXT_BYTES) {
    return text;
  }

  const fixed = joinBlocks(header, footer, TRUNCATED);
  let remaining = budget - Buffer.byteLength(fixed);
  let encodedRemaining = MAX_ENCODED_TEXT_BYTES - encodedBytes(fixed);
  const kept: string[] = [];
  for (const line of body.split(NEWLINE_CHAR)) {
    const piece = line + NEWLINE_CHAR;
    remaining -= Buffer.byteLength(piece);
    encodedRemaining -= encodedBytes(piece) - MIN_QUOTED_TOKEN_LENGTH;
    if (remaining < ZERO || encodedRemaining < ZERO) {
      break;
    }
    kept.push(line);
  }
  return joinBlocks(header, kept.join(NEWLINE_CHAR), footer, TRUNCATED);
}
