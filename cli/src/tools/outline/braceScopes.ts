import type { OutlineSymbol, OutlineSymbolKind } from "@dirpeek/shared";
import { FIRST_LINE_NUMBER, ONE, ZERO } from "../../constants.js";
import { CHAR_CLOSE_BRACE, CHAR_OPEN_BRACE } from "./constants.js";
import type { ExtractedHeader } from "./language.js";

interface Scope {
  readonly symbol: OutlineSymbol;
  readonly bodyDepth: number;
  readonly parentName: string;
}

export class BraceScopes {
  private readonly scopes: Scope[] = [];
  private depth = ZERO;

  constructor(private readonly lines: readonly string[]) {}

  get topLevel(): boolean {
    return this.depth === ZERO;
  }

  get container(): { kind: OutlineSymbolKind; name: string } | undefined {
    const scope = this.scopes.at(-ONE);
    if (scope?.bodyDepth === this.depth) {
      return { kind: scope.symbol.kind, name: scope.parentName };
    }
    return undefined;
  }

  advance(
    lineIndex: number,
    symbol: OutlineSymbol | null,
    header?: ExtractedHeader,
    parentName = symbol?.name,
  ): number {
    let column = ZERO;
    if (symbol && parentName !== undefined && header?.stopChar === CHAR_OPEN_BRACE) {
      lineIndex = header.endLineIndex;
      column = header.stopColumn;
      this.scopes.push({ symbol, bodyDepth: this.depth + ONE, parentName });
    }

    const line = this.lines[lineIndex] ?? "";
    for (; column < line.length; column += ONE) {
      if (line[column] === CHAR_OPEN_BRACE) {
        this.depth += ONE;
      } else if (line[column] === CHAR_CLOSE_BRACE) {
        const scope = this.scopes.at(-ONE);
        if (scope?.bodyDepth === this.depth) {
          scope.symbol.endLine = lineIndex + FIRST_LINE_NUMBER;
          this.scopes.pop();
        }
        this.depth = Math.max(ZERO, this.depth - ONE);
      }
    }
    return lineIndex;
  }
}
