import fs from "node:fs/promises";
import {
  DEFAULT_READ_LINES_LIMIT,
  DEFAULT_RESPONSE_BYTE_BUDGET,
  LINE_TRUNCATION_MARKER,
  MAX_LINES_PER_FILE,
  MAX_READ_BATCH_ITEMS,
  type ReadLinesItemOutput,
  type ReadLinesToolInput,
  type ReadLinesToolOutput,
} from "@dirpeek/shared";
import {
  FIRST_LINE_NUMBER,
  MIN_READ_BATCH_ITEMS,
  NEWLINE_CHAR,
  ONE,
  UTF8_ENCODING,
  ZERO,
} from "../constants.js";
import { InvalidParamsError } from "../errors.js";
import {
  type ResolvedWorkspacePath,
  type WorkspaceFence,
} from "../security/workspaceFence.js";
import { splitTextLines } from "./lineSplitter.js";
import { clipLineToByteBudget } from "./textPreview.js";

function measureBatchBytes(
  items: readonly ReadLinesItemOutput[],
  truncated: boolean,
  remainingItems: number,
): number {
  const payload: ReadLinesToolOutput = {
    items,
    truncated,
    remainingItems,
    byteLength: DEFAULT_RESPONSE_BYTE_BUDGET,
  };
  return Buffer.byteLength(JSON.stringify(payload), UTF8_ENCODING);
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
    let resolved = resolvedByRequestedPath.get(item.path);
    if (resolved === undefined) {
      resolved = await fence.assertReadableTextFile(item.path);
      resolvedByRequestedPath.set(item.path, resolved);
    }
    resolvedItems.push({ item, resolved });
  }

  const linesByCanonicalPath = new Map<string, readonly string[]>();
  const outputs: ReadLinesItemOutput[] = [];
  let batchTruncated = false;
  let remainingItems = ZERO;

  for (let itemIndex = ZERO; itemIndex < resolvedItems.length; itemIndex += ONE) {
    const entry = resolvedItems[itemIndex];
    if (entry === undefined) {
      continue;
    }

    const { item, resolved } = entry;
    let allLines = linesByCanonicalPath.get(resolved.canonicalPath);
    if (allLines === undefined) {
      const rawContent = await fs.readFile(resolved.canonicalPath, UTF8_ENCODING);
      allLines = splitTextLines(rawContent);
      linesByCanonicalPath.set(resolved.canonicalPath, allLines);
    }
    const totalLines = allLines.length;

    const startLine = Math.max(FIRST_LINE_NUMBER, item.startLine ?? FIRST_LINE_NUMBER);
    const desiredEnd =
      item.endLine !== undefined
        ? item.endLine
        : startLine + DEFAULT_READ_LINES_LIMIT - ONE;

    if (desiredEnd < startLine) {
      throw new InvalidParamsError(
        `endLine (${desiredEnd}) must be greater than or equal to startLine (${startLine})`,
      );
    }

    if (totalLines === ZERO || startLine > totalLines) {
      const emptyItem: ReadLinesItemOutput = {
        path: resolved.relativePath,
        startLine,
        endLine: Math.max(startLine - ONE, ZERO),
        totalLines,
        content: "",
        truncated: false,
      };
      outputs.push(emptyItem);
      const nextRemaining = resolvedItems.length - itemIndex - ONE;
      if (measureBatchBytes(outputs, true, nextRemaining) > DEFAULT_RESPONSE_BYTE_BUDGET) {
        outputs.pop();
        batchTruncated = true;
        remainingItems = resolvedItems.length - itemIndex;
        break;
      }
      continue;
    }

    const perFileMaxEnd = startLine + MAX_LINES_PER_FILE - ONE;
    const cappedEnd = Math.min(totalLines, desiredEnd, perFileMaxEnd);
    const hitLineCap =
      cappedEnd < totalLines && (item.endLine === undefined || desiredEnd > cappedEnd);

    const selectedLines: string[] = [];
    let actualEndLine = startLine - ONE;
    let budgetTruncatedItem = false;

    for (let lineNumber = startLine; lineNumber <= cappedEnd; lineNumber += ONE) {
      const lineValue = allLines[lineNumber - ONE];
      if (lineValue === undefined) {
        continue;
      }
      selectedLines.push(lineValue);
      const candidateContent = selectedLines.join(NEWLINE_CHAR);
      const candidateItem: ReadLinesItemOutput = {
        path: resolved.relativePath,
        startLine,
        endLine: lineNumber,
        totalLines,
        content: candidateContent,
        truncated: hitLineCap || lineNumber < cappedEnd,
        nextStartLine: lineNumber + ONE,
      };
      const candidateRemaining = resolvedItems.length - itemIndex - ONE;
      const candidateBytes = measureBatchBytes(
        [...outputs, candidateItem],
        true,
        candidateRemaining,
      );
      if (candidateBytes > DEFAULT_RESPONSE_BYTE_BUDGET) {
        selectedLines.pop();
        budgetTruncatedItem = true;
        break;
      }
      actualEndLine = lineNumber;
    }

    if (budgetTruncatedItem && selectedLines.length === ZERO) {
      if (outputs.length === ZERO) {
        const oversizedLineText = allLines[startLine - ONE] ?? "";
        const candidateRemaining = resolvedItems.length - itemIndex - ONE;
        const hasMoreLines = startLine < totalLines;
        const buildOversizedItem = (preview: string): ReadLinesItemOutput => ({
          path: resolved.relativePath,
          startLine,
          endLine: startLine,
          totalLines,
          content: preview,
          truncated: true,
          lineTruncated: true,
          oversizedLines: [startLine],
          ...(hasMoreLines ? { nextStartLine: startLine + ONE } : {}),
        });
        const clippedPreview = clipLineToByteBudget(
          oversizedLineText,
          LINE_TRUNCATION_MARKER,
          (candidate) =>
            measureBatchBytes(
              [buildOversizedItem(candidate)],
              true,
              candidateRemaining,
            ) <= DEFAULT_RESPONSE_BYTE_BUDGET,
        );
        if (clippedPreview !== null) {
          outputs.push(buildOversizedItem(clippedPreview));
          batchTruncated = true;
          remainingItems = candidateRemaining;
          break;
        }
      }
      batchTruncated = true;
      remainingItems = resolvedItems.length - itemIndex;
      break;
    }

    const itemTruncated = budgetTruncatedItem || hitLineCap;
    const finalItem: ReadLinesItemOutput = itemTruncated
      ? {
          path: resolved.relativePath,
          startLine,
          endLine: actualEndLine,
          totalLines,
          content: selectedLines.join(NEWLINE_CHAR),
          truncated: true,
          nextStartLine: actualEndLine + ONE,
        }
      : {
          path: resolved.relativePath,
          startLine,
          endLine: actualEndLine,
          totalLines,
          content: selectedLines.join(NEWLINE_CHAR),
          truncated: false,
        };

    outputs.push(finalItem);

    if (budgetTruncatedItem) {
      batchTruncated = true;
      remainingItems = resolvedItems.length - itemIndex - ONE;
      break;
    }
    if (itemTruncated) {
      batchTruncated = true;
    }
  }

  const output: ReadLinesToolOutput = {
    items: outputs,
    truncated: batchTruncated,
    remainingItems,
    byteLength: ZERO,
  };
  output.byteLength = Buffer.byteLength(JSON.stringify(output), UTF8_ENCODING);
  return output;
}
