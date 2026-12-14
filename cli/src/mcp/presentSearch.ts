import { DEFAULT_RESPONSE_BYTE_BUDGET, type SearchToolOutput } from "@dirpeek/shared";
import { NEWLINE_CHAR, ONE, ZERO } from "../constants.js";
import { TRUNCATED } from "./constants.js";

function renderHunks(result: SearchToolOutput, matchesOnly: boolean): string {
  const footer = (hits: number) =>
    `[truncated: ${hits} hits shown; scanned ${result.scannedFiles} files]`;
  const blocks: string[] = [];
  let remaining = DEFAULT_RESPONSE_BYTE_BUDGET - Buffer.byteLength(footer(result.hitCount));
  let hits = ZERO;

  for (const file of result.matches) {
    let previousLine: number | undefined;
    for (const hunk of file.hunks) {
      const matches = new Set(hunk.matchLines);
      const note = hunk.lineTruncated ? "[line truncated]" : "";
      if (note) {
        remaining -= Buffer.byteLength(note + NEWLINE_CHAR);
      }
      const hitsBeforeHunk = hits;
      const lines = hunk.content.split(NEWLINE_CHAR);
      for (const [offset, line] of lines.entries()) {
        const number = hunk.startLine + offset;
        const match = matches.has(number);
        if (matchesOnly && !match) {
          continue;
        }

        const prefix = previousLine === undefined
          ? `=== ${file.path} ===\n`
          : number > previousLine + ONE ? "---\n" : "";
        const row = `${prefix}L${number}${match ? "*" : ":"} ${line}`;
        if (matchesOnly) {
          remaining -= Buffer.byteLength(row + NEWLINE_CHAR);
          if (remaining < ZERO) {
            if (note && hits > hitsBeforeHunk) {
              blocks.push(note);
            }
            return [...blocks, footer(hits)].join(NEWLINE_CHAR);
          }
        }
        blocks.push(row);
        previousLine = number;
        if (match) {
          hits += ONE;
        }
      }
      if (note) {
        blocks.push(note);
      }
    }
  }
  if (matchesOnly || result.truncated) {
    blocks.push(footer(hits));
  }
  return blocks.join(NEWLINE_CHAR);
}

export function presentSearch(result: SearchToolOutput): string {
  const empty = `(no matches; scanned ${result.scannedFiles} files)`;
  if (result.files !== undefined) {
    const files = result.files.map(({ path, matchCount, firstLineNumber }) =>
      `${path} (${matchCount} ${matchCount === ONE ? "match" : "matches"}, first L${firstLineNumber})`
    );
    const text = files.join(NEWLINE_CHAR) || empty;
    return result.truncated ? `${text}\n${TRUNCATED}` : text;
  }

  const text = renderHunks(result, false);
  if (!result.matches.length) {
    return text ? `${empty}\n${text}` : empty;
  }
  return Buffer.byteLength(text) <= DEFAULT_RESPONSE_BYTE_BUDGET
    ? text
    : renderHunks(result, true);
}
