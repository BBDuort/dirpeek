import type { OutlineSymbol, OutlineSymbolKind } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, ONE, ZERO } from "../../constants.js";
import {
  CHAR_GREATER_THAN,
  CHAR_LESS_THAN,
  CHAR_OPEN_BRACE,
  CHAR_SEMICOLON,
  CHAR_SPACE,
} from "./constants.js";
import {
  countBracesOnLine,
  extractHeaderBeforeStop,
  normalizeSignature,
} from "./language.js";
import type { StrippedSource } from "./stripper.js";

interface MutableOutlineSymbol {
  name: string;
  kind: OutlineSymbolKind;
  signature: string;
  line: number;
  endLine?: number;
  parent?: string;
}

interface RustContainer {
  readonly kind: "impl" | "trait" | "namespace";
  readonly parentName: string;
  readonly bodyDepth: number;
}

interface OpenSymbolEntry {
  readonly symbol: MutableOutlineSymbol;
  readonly outerDepth: number;
}

const RUST_FN_PATTERN =
  /^(?:pub(?:\s*\([^)]*\))?\s+)?(?:(?:default|const|async|unsafe)\s+)*(?:extern\s+(?:"[^"]*"\s+)?)?fn\s+([A-Za-z_]\w*)\b/;
const RUST_STRUCT_PATTERN = /^(?:pub(?:\s*\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)\b/;
const RUST_ENUM_PATTERN = /^(?:pub(?:\s*\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)\b/;
const RUST_TRAIT_PATTERN =
  /^(?:pub(?:\s*\([^)]*\))?\s+)?(?:unsafe\s+)?trait\s+([A-Za-z_]\w*)\b/;
const RUST_TYPE_PATTERN = /^(?:pub(?:\s*\([^)]*\))?\s+)?type\s+([A-Za-z_]\w*)\b/;
const RUST_MOD_PATTERN = /^(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\b/;
const RUST_IMPL_PATTERN = /^(?:unsafe\s+)?impl\b/;
const RUST_IMPL_PREFIX_PATTERN = /^(?:unsafe\s+)?impl\b/;
const RUST_WHERE_CLAUSE_PATTERN = /\bwhere\b.*$/;
const RUST_FOR_SPLIT_PATTERN = /\s+for\s+/;
const RUST_TYPE_NAME_PATTERN = /([A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)\s*$/;

function stripBalancedGenerics(value: string): string {
  let result = "";
  let depth = ZERO;
  for (let index = ZERO; index < value.length; index += ONE) {
    const ch = value[index];
    if (ch === CHAR_LESS_THAN) {
      depth += ONE;
      continue;
    }
    if (ch === CHAR_GREATER_THAN) {
      depth = Math.max(ZERO, depth - ONE);
      continue;
    }
    if (depth === ZERO && ch !== undefined) {
      result += ch;
    }
  }
  return result.replace(/\s+/g, CHAR_SPACE).trim();
}

function extractCleanTypeIdentifier(raw: string): string {
  const withoutGenerics = stripBalancedGenerics(raw);
  const match = RUST_TYPE_NAME_PATTERN.exec(withoutGenerics);
  return match?.[ONE] ?? withoutGenerics;
}

function parseRustImplHeader(codeHeader: string): {
  readonly implName: string;
  readonly methodParent: string;
} {
  let remainder = codeHeader.replace(RUST_IMPL_PREFIX_PATTERN, "").trim();
  if (remainder.startsWith(CHAR_LESS_THAN)) {
    let depth = ZERO;
    let endIdx = ZERO;
    for (let index = ZERO; index < remainder.length; index += ONE) {
      const ch = remainder[index];
      if (ch === CHAR_LESS_THAN) {
        depth += ONE;
      } else if (ch === CHAR_GREATER_THAN) {
        depth -= ONE;
        if (depth === ZERO) {
          endIdx = index + ONE;
          break;
        }
      }
    }
    remainder = remainder.slice(endIdx).trim();
  }
  remainder = remainder.replace(RUST_WHERE_CLAUSE_PATTERN, "").trim();

  const forParts = remainder.split(RUST_FOR_SPLIT_PATTERN);
  if (forParts.length > ONE) {
    const traitPart = extractCleanTypeIdentifier(forParts[ZERO] ?? "");
    const targetPart = extractCleanTypeIdentifier(forParts[ONE] ?? "");
    return {
      implName: `${traitPart} for ${targetPart}`,
      methodParent: targetPart,
    };
  }

  const targetName = extractCleanTypeIdentifier(remainder);
  return {
    implName: targetName,
    methodParent: targetName,
  };
}

function getActiveContainer(
  containers: readonly RustContainer[],
  braceDepth: number,
): RustContainer | undefined {
  for (let index = containers.length - ONE; index >= ZERO; index -= ONE) {
    const entry = containers[index];
    if (entry !== undefined && entry.bodyDepth === braceDepth) {
      return entry;
    }
  }
  return undefined;
}

export function extractRustSymbols(stripped: StrippedSource): OutlineSymbol[] {
  const { codeLines, noCommentLines } = stripped;
  const symbols: MutableOutlineSymbol[] = [];
  const containers: RustContainer[] = [];
  const openSymbols: OpenSymbolEntry[] = [];
  let pendingSymbol: OpenSymbolEntry | null = null;
  let pendingContainer: {
    readonly kind: "impl" | "trait" | "namespace";
    readonly parentName: string;
    readonly outerDepth: number;
  } | null = null;
  let braceDepth = ZERO;

  for (let lineIdx = ZERO; lineIdx < codeLines.length; lineIdx += ONE) {
    const codeLine = codeLines[lineIdx] ?? "";
    const trimmedCode = codeLine.trim();
    const depthBeforeLine = braceDepth;
    const activeContainer = getActiveContainer(containers, depthBeforeLine);
    const isTopLevelOrMod =
      depthBeforeLine === ZERO || activeContainer?.kind === "namespace";
    const isMethodContainer =
      activeContainer?.kind === "impl" || activeContainer?.kind === "trait";

    let matchedSymbol: MutableOutlineSymbol | null = null;
    let matchedContainer: { readonly kind: "impl" | "trait" | "namespace"; readonly parentName: string } | null = null;
    let matchedBlockCapable = false;

    if (trimmedCode.length > ZERO) {
      const fnMatch = RUST_FN_PATTERN.exec(trimmedCode);
      if (fnMatch?.[ONE] !== undefined && (isTopLevelOrMod || isMethodContainer)) {
        const header = extractHeaderBeforeStop(
          codeLines,
          noCommentLines,
          lineIdx,
          `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
        );
        const parentName = activeContainer?.parentName;
        matchedSymbol = {
          name: fnMatch[ONE],
          kind: isMethodContainer ? "method" : "function",
          signature: normalizeSignature(header.displayHeader),
          line: lineIdx + FIRST_LINE_NUMBER,
          ...(parentName !== undefined ? { parent: parentName } : {}),
        };
        matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
      } else if (isTopLevelOrMod) {
        const parentName =
          activeContainer?.kind === "namespace" ? activeContainer.parentName : undefined;
        const structMatch = RUST_STRUCT_PATTERN.exec(trimmedCode);
        const enumMatch = structMatch === null ? RUST_ENUM_PATTERN.exec(trimmedCode) : null;
        const traitMatch =
          structMatch === null && enumMatch === null ? RUST_TRAIT_PATTERN.exec(trimmedCode) : null;
        const typeMatch =
          structMatch === null && enumMatch === null && traitMatch === null
            ? RUST_TYPE_PATTERN.exec(trimmedCode)
            : null;
        const modMatch =
          structMatch === null &&
          enumMatch === null &&
          traitMatch === null &&
          typeMatch === null
            ? RUST_MOD_PATTERN.exec(trimmedCode)
            : null;
        const implMatch =
          structMatch === null &&
          enumMatch === null &&
          traitMatch === null &&
          typeMatch === null &&
          modMatch === null
            ? RUST_IMPL_PATTERN.exec(trimmedCode)
            : null;

        if (structMatch?.[ONE] !== undefined) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          matchedSymbol = {
            name: structMatch[ONE],
            kind: "struct",
            signature: normalizeSignature(header.displayHeader),
            line: lineIdx + FIRST_LINE_NUMBER,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
          matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
        } else if (enumMatch?.[ONE] !== undefined) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          matchedSymbol = {
            name: enumMatch[ONE],
            kind: "enum",
            signature: normalizeSignature(header.displayHeader),
            line: lineIdx + FIRST_LINE_NUMBER,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
          matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
        } else if (traitMatch?.[ONE] !== undefined) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          matchedSymbol = {
            name: traitMatch[ONE],
            kind: "trait",
            signature: normalizeSignature(header.displayHeader),
            line: lineIdx + FIRST_LINE_NUMBER,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
          matchedContainer = { kind: "trait", parentName: traitMatch[ONE] };
          matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
        } else if (typeMatch?.[ONE] !== undefined) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          matchedSymbol = {
            name: typeMatch[ONE],
            kind: "type",
            signature: normalizeSignature(header.displayHeader),
            line: lineIdx + FIRST_LINE_NUMBER,
            ...(parentName !== undefined ? { parent: parentName } : {}),
          };
        } else if (modMatch?.[ONE] !== undefined) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          if (header.stopChar === CHAR_OPEN_BRACE) {
            matchedSymbol = {
              name: modMatch[ONE],
              kind: "namespace",
              signature: normalizeSignature(header.displayHeader),
              line: lineIdx + FIRST_LINE_NUMBER,
              ...(parentName !== undefined ? { parent: parentName } : {}),
            };
            matchedContainer = { kind: "namespace", parentName: modMatch[ONE] };
            matchedBlockCapable = true;
          }
        } else if (implMatch !== null) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          const parsedImpl = parseRustImplHeader(header.codeHeader);
          if (parsedImpl.implName.length > ZERO) {
            matchedSymbol = {
              name: parsedImpl.implName,
              kind: "impl",
              signature: normalizeSignature(header.displayHeader),
              line: lineIdx + FIRST_LINE_NUMBER,
              ...(parentName !== undefined ? { parent: parentName } : {}),
            };
            matchedContainer = { kind: "impl", parentName: parsedImpl.methodParent };
            matchedBlockCapable = header.stopChar === CHAR_OPEN_BRACE;
          }
        }
      }
    }

    if (matchedSymbol !== null) {
      symbols.push(matchedSymbol);
      if (matchedBlockCapable) {
        pendingSymbol = { symbol: matchedSymbol, outerDepth: depthBeforeLine };
      }
      if (matchedContainer !== null && matchedBlockCapable) {
        pendingContainer = {
          kind: matchedContainer.kind,
          parentName: matchedContainer.parentName,
          outerDepth: depthBeforeLine,
        };
      }
    }

    const { opens, closes } = countBracesOnLine(codeLine);
    if (opens > ZERO) {
      if (pendingSymbol !== null && depthBeforeLine <= pendingSymbol.outerDepth) {
        if (depthBeforeLine + opens - closes <= pendingSymbol.outerDepth) {
          pendingSymbol.symbol.endLine = lineIdx + FIRST_LINE_NUMBER;
        } else {
          openSymbols.push(pendingSymbol);
        }
        pendingSymbol = null;
      }
      if (pendingContainer !== null && depthBeforeLine <= pendingContainer.outerDepth) {
        if (depthBeforeLine + opens - closes > pendingContainer.outerDepth) {
          containers.push({
            kind: pendingContainer.kind,
            parentName: pendingContainer.parentName,
            bodyDepth: pendingContainer.outerDepth + ONE,
          });
        }
        pendingContainer = null;
      }
    } else if (trimmedCode.includes(CHAR_SEMICOLON)) {
      pendingSymbol = null;
      pendingContainer = null;
    }

    braceDepth = Math.max(ZERO, braceDepth + opens - closes);

    while (openSymbols.length > ZERO) {
      const top = openSymbols[openSymbols.length - ONE];
      if (top !== undefined && braceDepth <= top.outerDepth) {
        top.symbol.endLine = lineIdx + FIRST_LINE_NUMBER;
        openSymbols.pop();
      } else {
        break;
      }
    }

    while (containers.length > ZERO) {
      const top = containers[containers.length - ONE];
      if (top !== undefined && braceDepth < top.bodyDepth) {
        containers.pop();
      } else {
        break;
      }
    }
  }

  return symbols;
}
