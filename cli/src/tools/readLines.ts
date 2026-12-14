import fs from "node:fs/promises";
import {
  DEFAULT_LINE_NUMBERS,
  DEFAULT_READ_LINES_LIMIT,
  DEFAULT_RESPONSE_BYTE_BUDGET,
  LINE_TRUNCATION_MARKER,
  MAX_LINES_PER_FILE,
  MAX_READ_BATCH_ITEMS,
  type OutlineSymbol,
  type ReadLinesItemOutput,
  type ReadLinesToolInput,
  type ReadLinesToolOutput,
} from "@dirpeek/shared";
import {
  FIRST_LINE_NUMBER,
  LINE_NUMBER_SEPARATOR,
  MIN_READ_BATCH_ITEMS,
  NEWLINE_CHAR,
  ONE,
  PREVIEW_HALF_DIVISOR,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { InvalidParamsError } from "../errors.js";
import {
  type ResolvedWorkspacePath,
  type WorkspaceFence,
} from "../security/workspaceFence.js";
import { splitTextLines } from "./lineSplitter.js";
import { OUTLINE_LINE_PREFIX } from "./outline/constants.js";
import { readFileSymbols, resolveReadSymbol, validateSymbolSelector } from "./readSymbols.js";
import { clipLineToByteBudget } from "./textPreview.js";

interface CachedFile {
  readonly content: string;
  readonly lines: readonly string[];
  symbols?: readonly OutlineSymbol[];
}

function measureBatchBytes(batch: ReadLinesToolOutput): number {
  return Buffer.byteLength(JSON.stringify(batch), UTF8_ENCODING);
}

function fitLineRange(
  lines: readonly string[],
  metadata: Pick<ReadLinesItemOutput, "path" | "symbol" | "startLine" | "totalLines">,
  hitLineCap: boolean,
  fits: (item: ReadLinesItemOutput) => boolean,
): ReadLinesItemOutput | undefined {
  function build(count: number): ReadLinesItemOutput {
    const endLine = metadata.startLine + count - ONE;
    const truncated = hitLineCap || count < lines.length;
    return {
      ...metadata,
      endLine,
      content: lines.slice(ZERO, count).join(NEWLINE_CHAR),
      truncated,
      ...(truncated ? { nextStartLine: endLine + ONE } : {}),
    };
  }

  const complete = build(lines.length);
  if (fits(complete)) {
    return complete;
  }
  let best: ReadLinesItemOutput | undefined;
  let low = ONE;
  let high = lines.length - ONE;
  while (low <= high) {
    const count = Math.floor((low + high) / PREVIEW_HALF_DIVISOR);
    const candidate = build(count);
    if (fits(candidate)) {
      best = candidate;
      low = count + ONE;
    } else {
      high = count - ONE;
    }
  }
  return best;
}

export async function executeReadLinesTool(
  fence: WorkspaceFence,
  input: ReadLinesToolInput,
): Promise<ReadLinesToolOutput> {
  if (input.items.length < MIN_READ_BATCH_ITEMS || input.items.length > MAX_READ_BATCH_ITEMS) {
    throw new InvalidParamsError(
      `items must contain between ${MIN_READ_BATCH_ITEMS} and ${MAX_READ_BATCH_ITEMS} entries`,
    );
  }

  const resolvedByRequestedPath = new Map<string, ResolvedWorkspacePath>();
  const resolvedItems: Array<{
    readonly item: ReadLinesToolInput["items"][number];
    readonly resolved: ResolvedWorkspacePath;
  }> = [];

  for (const item of input.items) {
    validateSymbolSelector(item);
    let resolved = resolvedByRequestedPath.get(item.path);
    if (resolved === undefined) {
      resolved = await fence.assertReadableTextFile(item.path);
      resolvedByRequestedPath.set(item.path, resolved);
    }
    resolvedItems.push({ item, resolved });
  }

  const files = new Map<string, CachedFile>();
  const outputs: ReadLinesItemOutput[] = [];
  const numbered = input.lineNumbers ?? DEFAULT_LINE_NUMBERS;
  const prefix = (line: number) => numbered ? `${OUTLINE_LINE_PREFIX}${line}${LINE_NUMBER_SEPARATOR}` : "";

  for (const { item, resolved } of resolvedItems) {
    const { canonicalPath, relativePath: path } = resolved;
    let file = files.get(canonicalPath);
    if (!file) {
      const content = await fs.readFile(canonicalPath, UTF8_ENCODING);
      file = { content, lines: splitTextLines(content) };
      files.set(canonicalPath, file);
    }

    let startLine = Math.max(FIRST_LINE_NUMBER, item.startLine ?? FIRST_LINE_NUMBER);
    let endLine = item.endLine;
    if (item.symbol !== undefined) {
      file.symbols ??= readFileSymbols(path, file.content);
      const symbol = resolveReadSymbol(file.symbols, item.symbol);
      startLine = symbol.line;
      endLine = symbol.endLine ?? symbol.line;
    }

    const desiredEnd = endLine ?? startLine + DEFAULT_READ_LINES_LIMIT - ONE;
    if (desiredEnd < startLine) {
      throw new InvalidParamsError(
        `endLine (${desiredEnd}) must be greater than or equal to startLine (${startLine})`,
      );
    }

    const totalLines = file.lines.length;
    const metadata = {
      path,
      ...(item.symbol !== undefined ? { symbol: item.symbol } : {}),
      startLine,
      totalLines,
    };
    const remaining = resolvedItems.length - outputs.length - ONE;
    const fits = (candidate: ReadLinesItemOutput) =>
      measureBatchBytes({
        items: [...outputs, candidate],
        truncated: candidate.truncated,
        remainingItems: remaining,
        byteLength: DEFAULT_RESPONSE_BYTE_BUDGET,
      }) <= DEFAULT_RESPONSE_BYTE_BUDGET;

    if (startLine > totalLines) {
      const empty = { ...metadata, endLine: startLine - ONE, content: "", truncated: false };
      if (!fits(empty)) {
        break;
      }
      outputs.push(empty);
      continue;
    }

    const cappedEnd = Math.min(totalLines, desiredEnd, startLine + MAX_LINES_PER_FILE - ONE);
    const hitLineCap = cappedEnd < totalLines && (endLine === undefined || desiredEnd > cappedEnd);
    const lines = file.lines.slice(startLine - ONE, cappedEnd);
    const selected = numbered ? lines.map((line, index) => prefix(startLine + index) + line) : lines;
    const result = fitLineRange(selected, metadata, hitLineCap, fits);
    if (!result) {
      if (outputs.length === ZERO) {
        const oversized = (preview: string): ReadLinesItemOutput => ({
          ...metadata,
          endLine: startLine,
          content: prefix(startLine) + preview,
          truncated: true,
          lineTruncated: true,
          oversizedLines: [startLine],
          ...(startLine < totalLines ? { nextStartLine: startLine + ONE } : {}),
        });
        const preview = clipLineToByteBudget(
          file.lines[startLine - ONE] ?? "",
          LINE_TRUNCATION_MARKER,
          (candidate) => fits(oversized(candidate)),
        );
        if (preview !== null) {
          outputs.push(oversized(preview));
        }
      }
      break;
    }

    outputs.push(result);
    if (result.endLine < cappedEnd) {
      break;
    }
  }

  const remainingItems = resolvedItems.length - outputs.length;
  const output: ReadLinesToolOutput = {
    items: outputs,
    truncated: remainingItems > ZERO || outputs.some((item) => item.truncated),
    remainingItems,
    byteLength: ZERO,
  };
  let bytes = measureBatchBytes(output);
  while (bytes !== output.byteLength) {
    output.byteLength = bytes;
    bytes = measureBatchBytes(output);
  }
  return output;
}
