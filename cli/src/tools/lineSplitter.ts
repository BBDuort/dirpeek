import { CARRIAGE_RETURN_CHAR, NEWLINE_CHAR, ONE, ZERO } from "../constants.js";

export function splitTextLines(content: string): string[] {
  if (content === "") {
    return [];
  }
  const normalized = content.replaceAll(`${CARRIAGE_RETURN_CHAR}${NEWLINE_CHAR}`, NEWLINE_CHAR);
  const lines = normalized.split(NEWLINE_CHAR);
  if (lines.length > ZERO && lines[lines.length - ONE] === "") {
    lines.pop();
  }
  return lines;
}
