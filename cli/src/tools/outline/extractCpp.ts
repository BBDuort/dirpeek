import type { OutlineSymbol, OutlineSymbolKind } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, ONE, ZERO } from "../../constants.js";
import {
  CHAR_CLOSE_PAREN,
  CHAR_COLON,
  CHAR_EQUALS,
  CHAR_HASH,
  CHAR_LESS_THAN,
  CHAR_OPEN_BRACE,
  CHAR_OPEN_PAREN,
  CHAR_SEMICOLON,
  CPP_CLASS_VIRT_SPECIFIERS,
  CPP_CONTROL_KEYWORDS,
  DOUBLE_COLON,
  NOT_FOUND_INDEX,
  TWO,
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

interface CppContainer {
  readonly kind: "namespace" | "class" | "struct";
  readonly name: string;
  readonly bodyDepth: number;
}

interface OpenSymbolEntry {
  readonly symbol: MutableOutlineSymbol;
  readonly outerDepth: number;
}

const CPP_NAMESPACE_PATTERN = /^namespace\s+([A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)\b/;
const CPP_CLASS_PREFIX_PATTERN = /^class\s+/;
const CPP_STRUCT_PREFIX_PATTERN = /^(?:typedef\s+)?struct\s+/;
const CPP_ATTRIBUTE_BRACKET_PATTERN = /\[\[[\s\S]*?\]\]/g;
const CPP_ATTRIBUTE_CALL_PATTERN = /\b(?:alignas|__declspec)\s*\([^)]*\)/g;
const CPP_GNU_ATTRIBUTE_PATTERN = /\b__attribute__\s*\(\([^)]*\)\)/g;
const CPP_IDENTIFIER_TOKEN_PATTERN = /[A-Za-z_]\w*/g;
const CPP_RECORD_STOP_CHARS = `${CHAR_COLON}${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}${CHAR_LESS_THAN}`;
const CPP_ENUM_PATTERN = /^(?:typedef\s+)?enum\s+(?:(?:class|struct)\s+)?([A-Za-z_]\w*)\b/;
const CPP_USING_ALIAS_PATTERN = /^using\s+([A-Za-z_]\w*)\s*=/;
const CPP_TYPEDEF_PATTERN = /^typedef\b/;
const CPP_TYPEDEF_FNPTR_PATTERN = /\(\s*\*\s*([A-Za-z_]\w*)\s*\)/;
const CPP_TYPEDEF_ALIAS_PATTERN = /([A-Za-z_]\w*)(?:\s*\[[^\]]*\])*\s*$/;
const CPP_ACCESS_SPECIFIER_PATTERN = /^(?:public|private|protected)\s*:/;
const CPP_TEMPLATE_PREFIX_PATTERN = /^template\s*<[^>]*>\s*/;
const CPP_FUNC_CALLABLE_PATTERN = /(?:^|[\s*&>])(~?[A-Za-z_]\w*(?:::\s*~?[A-Za-z_]\w*)*)\s*$/;
const CPP_LEADING_KEYWORD_PATTERN = /^([A-Za-z_]\w*)\b/;
const CPP_VIRTUAL_OR_OVERRIDE_PATTERN = /\b(?:virtual|override|final)\b|=\s*0\s*$/;

function extractCppRecordName(
  trimmedCode: string,
  kind: "class" | "struct",
): string | null {
  const prefixPattern =
    kind === "class" ? CPP_CLASS_PREFIX_PATTERN : CPP_STRUCT_PREFIX_PATTERN;
  const prefixMatch = prefixPattern.exec(trimmedCode);
  if (prefixMatch === null) {
    return null;
  }
  const rest = trimmedCode.slice(prefixMatch[ZERO].length);
  let stopIndex = rest.length;
  for (let index = ZERO; index < rest.length; index += ONE) {
    const ch = rest[index];
    if (ch !== undefined && CPP_RECORD_STOP_CHARS.includes(ch)) {
      stopIndex = index;
      break;
    }
  }
  const headSegment = rest
    .slice(ZERO, stopIndex)
    .replace(CPP_ATTRIBUTE_BRACKET_PATTERN, " ")
    .replace(CPP_GNU_ATTRIBUTE_PATTERN, " ")
    .replace(CPP_ATTRIBUTE_CALL_PATTERN, " ");
  const tokens = headSegment.match(CPP_IDENTIFIER_TOKEN_PATTERN);
  if (tokens === null) {
    return null;
  }
  while (tokens.length > ZERO) {
    const last = tokens[tokens.length - ONE];
    if (last !== undefined && CPP_CLASS_VIRT_SPECIFIERS.has(last)) {
      tokens.pop();
    } else {
      break;
    }
  }
  return tokens[tokens.length - ONE] ?? null;
}

function getActiveContainer(
  containers: readonly CppContainer[],
  braceDepth: number,
): CppContainer | undefined {
  for (let index = containers.length - ONE; index >= ZERO; index -= ONE) {
    const entry = containers[index];
    if (entry !== undefined && entry.bodyDepth === braceDepth) {
      return entry;
    }
  }
  return undefined;
}

function parseTypedefAlias(codeHeader: string): string | null {
  const fnPtrMatch = CPP_TYPEDEF_FNPTR_PATTERN.exec(codeHeader);
  if (fnPtrMatch?.[ONE] !== undefined) {
    return fnPtrMatch[ONE];
  }
  const aliasMatch = CPP_TYPEDEF_ALIAS_PATTERN.exec(codeHeader.trim());
  return aliasMatch?.[ONE] ?? null;
}

function parseCallableFromHeader(
  codeHeader: string,
  allowUnqualifiedWithoutReturn: boolean,
): { readonly name: string; readonly owner?: string } | null {
  const cleaned = codeHeader.replace(CPP_TEMPLATE_PREFIX_PATTERN, "").trim();
  const leadingKw = CPP_LEADING_KEYWORD_PATTERN.exec(cleaned)?.[ONE];
  if (leadingKw !== undefined && CPP_CONTROL_KEYWORDS.has(leadingKw)) {
    return null;
  }

  const openParenIdx = cleaned.indexOf(CHAR_OPEN_PAREN);
  const closeParenIdx = cleaned.lastIndexOf(CHAR_CLOSE_PAREN);
  if (
    openParenIdx === NOT_FOUND_INDEX ||
    closeParenIdx === NOT_FOUND_INDEX ||
    closeParenIdx < openParenIdx
  ) {
    return null;
  }

  const beforeParen = cleaned.slice(ZERO, openParenIdx).trim();
  if (beforeParen.length === ZERO || beforeParen.includes(CHAR_EQUALS)) {
    return null;
  }

  const callableMatch = CPP_FUNC_CALLABLE_PATTERN.exec(beforeParen);
  const rawCallable = callableMatch?.[ONE]?.replace(/\s+/g, "");
  if (rawCallable === undefined || rawCallable.length === ZERO) {
    return null;
  }

  const bareName = rawCallable.startsWith("~") ? rawCallable.slice(ONE) : rawCallable;
  if (CPP_CONTROL_KEYWORDS.has(bareName)) {
    return null;
  }

  const doubleColonIdx = rawCallable.lastIndexOf(DOUBLE_COLON);
  if (doubleColonIdx !== NOT_FOUND_INDEX) {
    const owner = rawCallable.slice(ZERO, doubleColonIdx);
    const methodName = rawCallable.slice(doubleColonIdx + TWO);
    const bareMethod = methodName.startsWith("~") ? methodName.slice(ONE) : methodName;
    if (CPP_CONTROL_KEYWORDS.has(bareMethod) || methodName.length === ZERO) {
      return null;
    }
    return { name: methodName, owner };
  }

  if (!allowUnqualifiedWithoutReturn && beforeParen === rawCallable) {
    return null;
  }

  return { name: rawCallable };
}

export function extractCppSymbols(stripped: StrippedSource): OutlineSymbol[] {
  const { codeLines, noCommentLines } = stripped;
  const symbols: MutableOutlineSymbol[] = [];
  const containers: CppContainer[] = [];
  const openSymbols: OpenSymbolEntry[] = [];
  let pendingSymbol: OpenSymbolEntry | null = null;
  let pendingContainer: {
    readonly kind: "namespace" | "class" | "struct";
    readonly name: string;
    readonly outerDepth: number;
  } | null = null;
  let braceDepth = ZERO;

  for (let lineIdx = ZERO; lineIdx < codeLines.length; lineIdx += ONE) {
    const codeLine = codeLines[lineIdx] ?? "";
    const trimmedCode = codeLine.trim();
    const depthBeforeLine = braceDepth;
    const lineNumber = lineIdx + FIRST_LINE_NUMBER;
    const activeContainer = getActiveContainer(containers, depthBeforeLine);
    const isTopLevelOrNamespace =
      depthBeforeLine === ZERO || activeContainer?.kind === "namespace";
    const isRecordBody =
      activeContainer?.kind === "class" || activeContainer?.kind === "struct";

    let matchedSymbol: MutableOutlineSymbol | null = null;
    let matchedContainerKind: "namespace" | "class" | "struct" | null = null;
    let matchedBlockCapable = false;

    if (
      trimmedCode.length > ZERO &&
      !trimmedCode.startsWith(CHAR_HASH) &&
      !CPP_ACCESS_SPECIFIER_PATTERN.test(trimmedCode)
    ) {
      if (isTopLevelOrNamespace) {
        const parentNamespace =
          activeContainer?.kind === "namespace" ? activeContainer.name : undefined;
        const nsMatch = CPP_NAMESPACE_PATTERN.exec(trimmedCode);
        const className =
          nsMatch === null ? extractCppRecordName(trimmedCode, "class") : null;
        const structName =
          nsMatch === null && className === null
            ? extractCppRecordName(trimmedCode, "struct")
            : null;
        const enumMatch =
          nsMatch === null && className === null && structName === null
            ? CPP_ENUM_PATTERN.exec(trimmedCode)
            : null;
        const usingMatch =
          nsMatch === null && className === null && structName === null && enumMatch === null
            ? CPP_USING_ALIAS_PATTERN.exec(trimmedCode)
            : null;
        const isTypedef =
          nsMatch === null &&
          className === null &&
          structName === null &&
          enumMatch === null &&
          usingMatch === null &&
          CPP_TYPEDEF_PATTERN.test(trimmedCode);

        if (nsMatch?.[ONE] !== undefined) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          if (header.stopChar === CHAR_OPEN_BRACE) {
            matchedSymbol = {
              name: nsMatch[ONE],
              kind: "namespace",
              signature: normalizeSignature(header.displayHeader),
              line: lineNumber,
              ...(parentNamespace !== undefined ? { parent: parentNamespace } : {}),
            };
            matchedContainerKind = "namespace";
            matchedBlockCapable = true;
          }
        } else if (className !== null) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          if (header.stopChar === CHAR_OPEN_BRACE) {
            matchedSymbol = {
              name: className,
              kind: "class",
              signature: normalizeSignature(header.displayHeader),
              line: lineNumber,
              ...(parentNamespace !== undefined ? { parent: parentNamespace } : {}),
            };
            matchedContainerKind = "class";
            matchedBlockCapable = true;
          }
        } else if (structName !== null) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          if (header.stopChar === CHAR_OPEN_BRACE) {
            matchedSymbol = {
              name: structName,
              kind: "struct",
              signature: normalizeSignature(header.displayHeader),
              line: lineNumber,
              ...(parentNamespace !== undefined ? { parent: parentNamespace } : {}),
            };
            matchedContainerKind = "struct";
            matchedBlockCapable = true;
          }
        } else if (enumMatch?.[ONE] !== undefined) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          if (header.stopChar === CHAR_OPEN_BRACE) {
            matchedSymbol = {
              name: enumMatch[ONE],
              kind: "enum",
              signature: normalizeSignature(header.displayHeader),
              line: lineNumber,
              ...(parentNamespace !== undefined ? { parent: parentNamespace } : {}),
            };
            matchedBlockCapable = true;
          }
        } else if (usingMatch?.[ONE] !== undefined) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            CHAR_SEMICOLON,
          );
          matchedSymbol = {
            name: usingMatch[ONE],
            kind: "type",
            signature: normalizeSignature(header.displayHeader),
            line: lineNumber,
            ...(parentNamespace !== undefined ? { parent: parentNamespace } : {}),
          };
        } else if (isTypedef) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          if (header.stopChar === CHAR_SEMICOLON) {
            const aliasName = parseTypedefAlias(header.codeHeader);
            if (aliasName !== null) {
              matchedSymbol = {
                name: aliasName,
                kind: "type",
                signature: normalizeSignature(header.displayHeader),
                line: lineNumber,
                ...(parentNamespace !== undefined ? { parent: parentNamespace } : {}),
              };
            }
          }
        } else if (
          trimmedCode.includes(CHAR_OPEN_PAREN) ||
          CPP_TEMPLATE_PREFIX_PATTERN.test(trimmedCode)
        ) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          if (header.stopChar === CHAR_OPEN_BRACE) {
            const callable = parseCallableFromHeader(header.codeHeader, false);
            if (callable !== null) {
              const parent = callable.owner ?? parentNamespace;
              matchedSymbol = {
                name: callable.name,
                kind: callable.owner !== undefined ? "method" : "function",
                signature: normalizeSignature(header.displayHeader),
                line: lineNumber,
                ...(parent !== undefined ? { parent } : {}),
              };
              matchedBlockCapable = true;
            }
          }
        }
      } else if (isRecordBody && activeContainer !== undefined) {
        if (trimmedCode.includes(CHAR_OPEN_PAREN)) {
          const header = extractHeaderBeforeStop(
            codeLines,
            noCommentLines,
            lineIdx,
            `${CHAR_OPEN_BRACE}${CHAR_SEMICOLON}`,
          );
          const isDefinition = header.stopChar === CHAR_OPEN_BRACE;
          const isVirtualDecl =
            header.stopChar === CHAR_SEMICOLON &&
            CPP_VIRTUAL_OR_OVERRIDE_PATTERN.test(header.codeHeader);
          if (isDefinition || isVirtualDecl) {
            const callable = parseCallableFromHeader(header.codeHeader, true);
            if (callable !== null) {
              matchedSymbol = {
                name: callable.name,
                kind: "method",
                signature: normalizeSignature(header.displayHeader),
                line: lineNumber,
                parent: activeContainer.name,
              };
              matchedBlockCapable = isDefinition;
            }
          }
        }
      }
    }

    if (matchedSymbol !== null) {
      symbols.push(matchedSymbol);
      if (matchedBlockCapable) {
        pendingSymbol = { symbol: matchedSymbol, outerDepth: depthBeforeLine };
      }
      if (matchedContainerKind !== null && matchedBlockCapable) {
        pendingContainer = {
          kind: matchedContainerKind,
          name: matchedSymbol.name,
          outerDepth: depthBeforeLine,
        };
      }
    }

    const { opens, closes } = countBracesOnLine(codeLine);
    if (opens > ZERO) {
      if (pendingSymbol !== null && depthBeforeLine <= pendingSymbol.outerDepth) {
        if (depthBeforeLine + opens - closes <= pendingSymbol.outerDepth) {
          pendingSymbol.symbol.endLine = lineNumber;
        } else {
          openSymbols.push(pendingSymbol);
        }
        pendingSymbol = null;
      }
      if (pendingContainer !== null && depthBeforeLine <= pendingContainer.outerDepth) {
        if (depthBeforeLine + opens - closes > pendingContainer.outerDepth) {
          containers.push({
            kind: pendingContainer.kind,
            name: pendingContainer.name,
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
        top.symbol.endLine = lineNumber;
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
