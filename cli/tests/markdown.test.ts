import path from "node:path";
import {
  DEFAULT_RESPONSE_BYTE_BUDGET,
  MAX_OUTLINE_SYMBOLS_PER_FILE,
  MAX_SCANNABLE_FILE_BYTES,
} from "@dirpeek/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { ONE, ZERO } from "../src/constants.js";
import { SecurityFenceError } from "../src/errors.js";
import { createWorkspaceFence, type WorkspaceFence } from "../src/security/workspaceFence.js";
import { executeOutlineTool, extractOutlineSymbols } from "../src/tools/outline/index.js";
import { executeReadLinesTool } from "../src/tools/readLines.js";
import { createDirEscapeLink, createTempWorkspace, writeWorkspaceFile } from "./helpers.js";

const GUIDE = "guide.md";
const INTRO_LINE = 2;
const INSTALL_LINE = 4;
const PLATFORM_LINE = 5;
const PLATFORM_END = 6;
const NEXT_LINE = 8;
const LAST_LINE = 9;
const BUDGET_FILES = 3;
const HEADING_WIDTH = 100;

describe("Markdown sections", () => {
  it("normalizes ATX names and closes nested ranges at siblings, ancestors and EOF", () => {
    const source = [
      "Preamble",
      "#  Getting\t started  ## ",
      "Intro",
      "   ## Install",
      "### C#",
      "Instructions",
      "  ",
      "## Next",
      "# End",
      "",
      "",
    ].join("\r\n");
    expect(extractOutlineSymbols(source, "markdown")).toEqual([
      {
        kind: "section", name: "Getting started", signature: "# Getting started",
        line: INTRO_LINE, endLine: NEXT_LINE,
      },
      {
        kind: "section", name: "Install", signature: "## Install", parent: "Getting started",
        line: INSTALL_LINE, endLine: PLATFORM_END,
      },
      {
        kind: "section", name: "C#", signature: "### C#", parent: "Install",
        line: PLATFORM_LINE, endLine: PLATFORM_END,
      },
      {
        kind: "section", name: "Next", signature: "## Next", parent: "Getting started",
        line: NEXT_LINE, endLine: NEXT_LINE,
      },
      { kind: "section", name: "End", signature: "# End", line: LAST_LINE, endLine: LAST_LINE },
    ]);
  });

  it("requires matching fence characters, sufficient length and a clean closing line", () => {
    const lines = [
      "# Top",
      "   ````ts", "# Hidden", "```", "# Still hidden", "~~~~", "## Hidden too",
      "```` more", "### Hidden again", "  `````  ",
      "#### Four",
      "~~~ text", "# Hidden", "```", "## Inside", "~~~\t",
      "##### Five",
      "    # Indented code", "#no-space", "####### Too deep", "\\# Escaped",
      "######\tSix ###",
      "```", "# Unclosed",
    ];
    const symbols = extractOutlineSymbols(lines.join("\n"), "markdown");
    expect(symbols.map(({ name, parent }) => [name, parent])).toEqual([
      ["Top", undefined], ["Four", "Top"], ["Five", "Four"], ["Six", "Five"],
    ]);
    expect(symbols.at(-ONE)?.endLine).toBe(lines.length);
  });
});

describe("Markdown tools", () => {
  let fence: WorkspaceFence;
  let outsideRoot: string;

  beforeEach(async () => {
    const workspace = await createTempWorkspace("dirpeek-markdown-");
    fence = await createWorkspaceFence(workspace.root);
    outsideRoot = workspace.outsideRoot;
    return workspace.cleanup;
  });

  it("returns only headers and headings, even with imports requested", async () => {
    await writeWorkspaceFile(fence.canonicalRoot, "notes.markdown", [
      "# Notes", "Private prose", "##  Section   Title ##", "```js",
      "import 'hidden';", "# Example", "```", "require('also-hidden')", "",
    ].join("\n"));
    const result = await executeOutlineTool(fence, { includeImports: true });
    expect(result.outline).toBe("=== notes.markdown [markdown] ===\nL1-8 # Notes\nL3-8 ## Section Title");
    expect(result.truncated).toBe(false);
  });

  it("reads a bare section with descendants and disambiguates siblings by parent", async () => {
    await writeWorkspaceFile(fence.canonicalRoot, GUIDE, [
      "# Local setup", "## Usage", "local", "### Tips", "tip", "",
      "## Limits", "limit", "# Remote", "## Usage ###", "remote", "# End",
    ].join("\r\n"));
    const read = (symbol: string) => executeReadLinesTool(fence, { items: [{ path: GUIDE, symbol }] });
    await expect(read("Usage")).rejects.toThrow(/Ambiguous.*Local setup\.Usage L2-5.*Remote\.Usage L10-11/);
    expect((await read("Local setup")).items[ZERO]?.content).toBe(
      "L1: # Local setup\nL2: ## Usage\nL3: local\nL4: ### Tips\nL5: tip\nL6: \nL7: ## Limits\nL8: limit",
    );
    expect((await read("Local setup.Usage")).items[ZERO]?.content).toBe(
      "L2: ## Usage\nL3: local\nL4: ### Tips\nL5: tip",
    );
    expect((await read("Remote.Usage")).items[ZERO]?.content).toBe("L10: ## Usage ###\nL11: remote");
  });

  it("fences directory walks, explicit outlines and symbol reads", async () => {
    const root = fence.canonicalRoot;
    await writeWorkspaceFile(root, ".gitignore", "ignored.md\n!.env.md\n");
    await writeWorkspaceFile(root, GUIDE, "# Visible");
    await writeWorkspaceFile(root, ".env.md", "# Hidden");
    await writeWorkspaceFile(root, "ignored.md", "# Hidden");
    await writeWorkspaceFile(root, "binary.md", "# Hidden\0");
    await writeWorkspaceFile(root, "large.md", "# Hidden" + "x".repeat(MAX_SCANNABLE_FILE_BYTES));
    await writeWorkspaceFile(outsideRoot, GUIDE, "# Hidden");
    await createDirEscapeLink(outsideRoot, path.join(root, "escape"));
    const result = await executeOutlineTool(fence, { glob: "*.md" });
    expect(result.outline).toBe("=== guide.md [markdown] ===\nL1 # Visible");
    for (const subpath of [".env.md", "ignored.md", "escape/guide.md", "../outside/guide.md"]) {
      await expect(executeOutlineTool(fence, { subpath })).rejects.toBeInstanceOf(SecurityFenceError);
      await expect(executeReadLinesTool(fence, {
        items: [{ path: subpath, symbol: "Hidden" }],
      })).rejects.toBeInstanceOf(SecurityFenceError);
    }
  });

  it("marks symbol overflow without truncating the last included section's range", async () => {
    const headings = Array.from({ length: MAX_OUTLINE_SYMBOLS_PER_FILE }, (_, i) => `# Heading ${i}`);
    await writeWorkspaceFile(fence.canonicalRoot, GUIDE, [...headings, "body", "# Overflow"].join("\n"));
    const result = await executeOutlineTool(fence);
    expect(result.truncated).toBe(true);
    expect(result.outline).toContain("[truncated]");
    expect(result.outline.split("\n")).toHaveLength(MAX_OUTLINE_SYMBOLS_PER_FILE + ONE);
    expect(result.outline).toContain(`L${headings.length}-${headings.length + ONE} # Heading`);
    expect(result.outline).not.toContain("Overflow");
  });

  it("fits complete multibyte headings into the serialized response budget", async () => {
    const heading = `# "${"界".repeat(HEADING_WIDTH)}"`;
    const content = Array<string>(MAX_OUTLINE_SYMBOLS_PER_FILE).fill(heading).join("\n");
    for (let index = ZERO; index < BUDGET_FILES; index += ONE) {
      await writeWorkspaceFile(fence.canonicalRoot, `page${index}.md`, content);
    }
    const result = await executeOutlineTool(fence);
    expect(result.truncated).toBe(true);
    expect(result.outline).toContain("[truncated]");
    expect(result.outline.endsWith(heading)).toBe(true);
    expect(result.byteLength).toBe(Buffer.byteLength(JSON.stringify(result)));
    expect(result.byteLength).toBeLessThanOrEqual(DEFAULT_RESPONSE_BYTE_BUDGET);
  });
});
