import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const workspaces = new Set(["shared", "cli", "relay"]);
const excluded = new Set(["node_modules", "dist", ".wrangler"]);
const firstLine = 1;
const failure = 1;

function* sourceFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && !excluded.has(entry.name)) {
      if (directory !== root || workspaces.has(entry.name)) {
        yield* sourceFiles(path);
      }
    } else if (entry.isFile() && /\.[cm]?ts$/i.test(entry.name)) {
      yield path;
    }
  }
}

function commentLines(path) {
  const text = readFileSync(path, "utf8");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
  const lines = new Set();
  function record(position) {
    lines.add(source.getLineAndCharacterOfPosition(position).line + firstLine);
  }
  function visit(node) {
    if (ts.isToken(node)) {
      ts.forEachTrailingCommentRange(text, node.end, record);
      ts.forEachLeadingCommentRange(text, node.pos, record);
    } else if (!ts.isJSDoc(node)) {
      node.getChildren(source).forEach(visit);
    }
  }
  visit(source);
  return lines;
}

const files = [...sourceFiles(root)];
for (const file of files) {
  for (const line of commentLines(file)) {
    console.error(`${relative(root, file).split(sep).join("/")}:${line} TypeScript comments are forbidden`);
    process.exitCode = failure;
  }
}
if (!process.exitCode) {
  console.log(`Checked ${files.length} TypeScript files. No comments found.`);
}
