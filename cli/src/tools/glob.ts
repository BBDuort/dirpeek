import { MAX_GLOB_PATTERN_LENGTH } from "@dirpeek/shared";
import {
  CURRENT_DIR_PREFIX,
  ONE,
  POSIX_SEPARATOR,
  ZERO,
} from "../constants.js";
import { InvalidParamsError } from "../errors.js";

const NOT_FOUND_INDEX = -1;
const GLOB_WILDCARD = "*";
const GLOB_SINGLE_CHAR = "?";
const GLOB_BRACE_OPEN = "{";
const GLOB_BRACE_CLOSE = "}";
const GLOB_BRACE_SEPARATOR = ",";
const GLOB_CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const REGEX_SPECIAL_CHARS_PATTERN = /[.+^$()|[\]\\]/g;
const REGEX_SEGMENT_ANY = "[^/]*";
const REGEX_SEGMENT_SINGLE = "[^/]";
const REGEX_GLOBSTAR_DIR = "(?:[^/]+/)*";
const REGEX_ANY_PATH = ".*";
const REGEX_ANCHOR_START = "^";
const REGEX_ANCHOR_END = "$";

export interface GlobMatcher {
  readonly pattern: string;
  matches(relativePosixPath: string): boolean;
}

function escapeRegexLiteral(character: string): string {
  return character.replace(REGEX_SPECIAL_CHARS_PATTERN, "\\$&");
}

function findMatchingBrace(pattern: string, openIndex: number): number {
  for (let index = openIndex + ONE; index < pattern.length; index += ONE) {
    const ch = pattern[index];
    if (ch === GLOB_BRACE_OPEN) {
      throw new InvalidParamsError("Nested brace groups are not supported in glob pattern");
    }
    if (ch === GLOB_BRACE_CLOSE) {
      return index;
    }
  }
  return NOT_FOUND_INDEX;
}

function translateGlobToRegexBody(pattern: string, allowBraces: boolean): string {
  let output = "";
  let index = ZERO;

  while (index < pattern.length) {
    const ch = pattern[index];
    if (ch === undefined) {
      break;
    }

    if (ch === GLOB_WILDCARD) {
      if (pattern[index + ONE] === GLOB_WILDCARD) {
        let afterStars = index + ONE;
        while (afterStars < pattern.length && pattern[afterStars] === GLOB_WILDCARD) {
          afterStars += ONE;
        }
        if (pattern[afterStars] === POSIX_SEPARATOR) {
          let nextIndex = afterStars + ONE;
          while (
            pattern[nextIndex] === GLOB_WILDCARD &&
            pattern[nextIndex + ONE] === GLOB_WILDCARD
          ) {
            let skipStars = nextIndex + ONE;
            while (skipStars < pattern.length && pattern[skipStars] === GLOB_WILDCARD) {
              skipStars += ONE;
            }
            if (pattern[skipStars] === POSIX_SEPARATOR) {
              nextIndex = skipStars + ONE;
            } else {
              break;
            }
          }
          output += REGEX_GLOBSTAR_DIR;
          index = nextIndex;
        } else {
          output += REGEX_ANY_PATH;
          index = afterStars;
        }
      } else {
        output += REGEX_SEGMENT_ANY;
        index += ONE;
      }
      continue;
    }

    if (ch === GLOB_SINGLE_CHAR) {
      output += REGEX_SEGMENT_SINGLE;
      index += ONE;
      continue;
    }

    if (ch === GLOB_BRACE_OPEN) {
      if (!allowBraces) {
        throw new InvalidParamsError("Nested brace groups are not supported in glob pattern");
      }
      const closeIndex = findMatchingBrace(pattern, index);
      if (closeIndex === NOT_FOUND_INDEX) {
        throw new InvalidParamsError("Unclosed brace group in glob pattern");
      }
      const groupContent = pattern.slice(index + ONE, closeIndex);
      if (groupContent.length === ZERO) {
        throw new InvalidParamsError("Empty brace group in glob pattern");
      }
      const alternatives = groupContent.split(GLOB_BRACE_SEPARATOR);
      const translatedAlternatives: string[] = [];
      for (const alt of alternatives) {
        if (alt.length === ZERO) {
          throw new InvalidParamsError("Empty alternative in glob brace group");
        }
        translatedAlternatives.push(translateGlobToRegexBody(alt, false));
      }
      output += `(?:${translatedAlternatives.join("|")})`;
      index = closeIndex + ONE;
      continue;
    }

    if (ch === GLOB_BRACE_CLOSE) {
      throw new InvalidParamsError("Unmatched closing brace in glob pattern");
    }

    output += escapeRegexLiteral(ch);
    index += ONE;
  }

  return output;
}

export function validateGlobPattern(rawGlob: string): string {
  if (rawGlob.trim().length === ZERO) {
    throw new InvalidParamsError("glob pattern must not be empty or whitespace");
  }
  if (rawGlob.length > MAX_GLOB_PATTERN_LENGTH) {
    throw new InvalidParamsError(
      `glob pattern must not exceed ${MAX_GLOB_PATTERN_LENGTH} characters`,
    );
  }
  if (GLOB_CONTROL_CHAR_PATTERN.test(rawGlob)) {
    throw new InvalidParamsError("glob pattern must not contain control or null characters");
  }
  const normalizedPattern = rawGlob.startsWith(CURRENT_DIR_PREFIX)
    ? rawGlob.slice(CURRENT_DIR_PREFIX.length)
    : rawGlob;
  if (normalizedPattern.length === ZERO) {
    throw new InvalidParamsError("glob pattern must not be empty");
  }
  translateGlobToRegexBody(normalizedPattern, true);
  return rawGlob;
}

function extractPosixBasename(relativePosixPath: string): string {
  const lastSlash = relativePosixPath.lastIndexOf(POSIX_SEPARATOR);
  return lastSlash === NOT_FOUND_INDEX
    ? relativePosixPath
    : relativePosixPath.slice(lastSlash + ONE);
}

export function compileGlobMatcher(rawGlob: string): GlobMatcher {
  validateGlobPattern(rawGlob);
  const matchAgainstFullPath = rawGlob.includes(POSIX_SEPARATOR);
  const normalizedPattern = rawGlob.startsWith(CURRENT_DIR_PREFIX)
    ? rawGlob.slice(CURRENT_DIR_PREFIX.length)
    : rawGlob;
  const regexBody = translateGlobToRegexBody(normalizedPattern, true);
  const compiled = new RegExp(`${REGEX_ANCHOR_START}${regexBody}${REGEX_ANCHOR_END}`);

  return {
    pattern: rawGlob,
    matches(relativePosixPath: string): boolean {
      const normalizedPath = relativePosixPath.startsWith(CURRENT_DIR_PREFIX)
        ? relativePosixPath.slice(CURRENT_DIR_PREFIX.length)
        : relativePosixPath;
      if (normalizedPath.length === ZERO) {
        return false;
      }
      const target = matchAgainstFullPath
        ? normalizedPath
        : extractPosixBasename(normalizedPath);
      return compiled.test(target);
    },
  };
}
