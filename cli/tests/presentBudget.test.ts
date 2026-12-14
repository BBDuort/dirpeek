import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  MAX_RELAY_PAYLOAD_BYTES,
  MAX_RESPONSE_BYTE_BUDGET,
  MAX_SEARCH_HITS,
  type GitDiffToolOutput,
} from "@dirpeek/shared";
import { describe, expect, it } from "vitest";
import { ONE, ZERO } from "../src/constants.js";
import { presentGitDiff, presentReadLines, presentTree } from "../src/mcp/present.js";
import { presentSearch } from "../src/mcp/presentSearch.js";
import { createWorkspaceFence } from "../src/security/workspaceFence.js";
import { executeReadLinesTool } from "../src/tools/readLines.js";
import { executeSearchTool } from "../src/tools/search.js";
import { createTempWorkspace, writeWorkspaceFile } from "./helpers.js";

const contextWidth = 320;
const controlWidth = 500;
const diff: GitDiffToolOutput = {
  isGitRepository: true, staged: false, diff: "", excludedFiles: ONE, truncated: false, byteLength: ZERO,
};

function checkBudget(text: string, budget = DEFAULT_RESPONSE_BYTE_BUDGET): void {
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(budget);
  const result = { content: [{ type: "text", text }] };
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(MAX_RELAY_PAYLOAD_BYTES);
  expect(text).not.toContain("\uFFFD");
}

describe("MCP plain-text byte limits", () => {
  it("reserves tree footer space without cutting through a multibyte entry", () => {
    const prefix = ".\n  first\n  ";
    const name = "é".repeat(Math.floor(
      (DEFAULT_RESPONSE_BYTE_BUDGET - Buffer.byteLength(prefix)) / Buffer.byteLength("é"),
    ));
    const text = presentTree({
      tree: prefix + name, root: ".", entryCount: ONE, truncated: true,
      byteLength: DEFAULT_RESPONSE_BYTE_BUDGET,
    });
    checkBudget(text);
    expect(text).toBe(".\n  first\n[truncated]");
  });

  it("drops context before hits when merged hunk markers exceed the budget", async ({ onTestFinished }) => {
    const ws = await createTempWorkspace("dirpeek-present-search-");
    onTestFinished(ws.cleanup);
    const pair = `hit\n${"é".repeat(contextWidth)}\n`;
    await writeWorkspaceFile(ws.root, "a", pair.repeat(MAX_SEARCH_HITS));
    const result = await executeSearchTool(await createWorkspaceFence(ws.root), {
      pattern: "hit", contextLines: ONE, maxHits: MAX_SEARCH_HITS,
    });
    expect(result.truncated).toBe(false);
    const text = presentSearch(result);
    checkBudget(text);
    expect(text.match(/\* hit/g)).toHaveLength(MAX_SEARCH_HITS);
    expect(text).toContain(`[truncated: ${MAX_SEARCH_HITS} hits shown; scanned 1 files]`);
  });

  it("keeps both continuation pointers for a full oversized read", async ({ onTestFinished }) => {
    const ws = await createTempWorkspace("dirpeek-present-read-");
    onTestFinished(ws.cleanup);
    const path = "a.txt";
    await writeWorkspaceFile(ws.root, path, "🌿".repeat(DEFAULT_RESPONSE_BYTE_BUDGET) + "\nnext");
    const batch = await executeReadLinesTool(await createWorkspaceFence(ws.root), {
      items: [{ path }, { path }],
    });
    const text = presentReadLines(batch);
    checkBudget(text);
    expect(text).toContain("nextStartLine=2 lineTruncated oversized=L1");
    expect(text).toMatch(/\n\[truncated; remainingItems=1\]$/);
  });

  it("bounds untracked paths and counts control escapes in the outer JSON envelope", () => {
    const path = "x".repeat(DEFAULT_RESPONSE_BYTE_BUDGET);
    const paths = presentGitDiff({ ...diff, untrackedFiles: ["one", path] });
    checkBudget(paths);
    expect(paths).toBe("[excluded=1]\nuntracked:\none\n[truncated]");

    const row = "+" + "\u0001".repeat(controlWidth) + "\n";
    const patch = row.repeat(Math.floor(MAX_RESPONSE_BYTE_BUDGET / Buffer.byteLength(row)));
    const text = presentGitDiff({ ...diff, diff: patch }, MAX_RESPONSE_BYTE_BUDGET);
    checkBudget(text, MAX_RESPONSE_BYTE_BUDGET);
    expect(text).toMatch(/^\[excluded=1\]\n\+/);
    expect(text).toMatch(/\n\[truncated\]$/);
  });
});
