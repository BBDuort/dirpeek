import path from "node:path";
import {
  INVALID_PARAMS,
  JSON_RPC_VERSION,
  MAX_WORKSPACE_NAME_LENGTH,
  MCP_METHOD_TOOLS_CALL,
  TOOL_NAME_WORKSPACES,
} from "@dirpeek/shared";
import { describe, expect, it, onTestFinished } from "vitest";
import { parseCliArgs } from "../src/cli/args.js";
import { CliUsageError } from "../src/cli/errors.js";
import { ONE } from "../src/constants.js";
import { createMcpDispatcher, type McpDispatcher } from "../src/mcp/dispatcher.js";
import { createDirEscapeLink, createTempWorkspace, initGitRepo, writeWorkspaceFile } from "./helpers.js";

const TOO_LONG = "a".repeat(MAX_WORKSPACE_NAME_LENGTH + ONE);
const INVALID_NAMES = ["", "bad name", "name/", " x", "abc\n", TOO_LONG];
const FILE = "example.ts";
const FILE_CALLS = [
  { name: "tree", args: {} },
  { name: "search", args: { pattern: "example" } },
  { name: "read_lines", args: { items: [{ path: FILE }] } },
  { name: "git_diff", args: {} },
  { name: "outline", args: {} },
];

function call(dispatcher: McpDispatcher, name: string, args?: unknown) {
  return dispatcher.dispatch({
    jsonrpc: JSON_RPC_VERSION,
    id: name,
    method: MCP_METHOD_TOOLS_CALL,
    params: { name, ...(args !== undefined ? { arguments: args } : {}) },
  });
}

async function workspaceRoot(): Promise<string> {
  const ws = await createTempWorkspace("dirpeek-names-");
  onTestFinished(ws.cleanup);
  return ws.root;
}

describe("workspace flags", () => {
  it.each(["perma", "temp", "serve"])("accepts either spelling on %s and rejects invalid aliases", (kind) => {
    const workspaceName = "Api.v2_DEV-1";
    const directory = "./docs";
    for (const args of [["--name", workspaceName, directory], [directory, `--name=${workspaceName}`]]) {
      expect(parseCliArgs([kind, ...args])).toMatchObject({ kind, workspaceName, directory });
    }
    expect(parseCliArgs([kind])).not.toHaveProperty("workspaceName");
    expect(parseCliArgs([kind, "--name=-alias"])).toMatchObject({ workspaceName: "-alias" });
    for (const args of [["--name"], ["--name", "--help"], ["--name="], ["--name", "bad name"]]) {
      expect(() => parseCliArgs([kind, ...args])).toThrow(/--name/);
    }
    for (const invalid of INVALID_NAMES) {
      expect(() => parseCliArgs([kind, `--name=${invalid}`])).toThrow(CliUsageError);
    }
  });

  it.each(["update", "rotate", "reset"])("rejects --name on perma %s", (subcommand) => {
    for (const args of [["--name", "app"], ["--name=app"]]) {
      expect(() => parseCliArgs(["perma", subcommand, ...args])).toThrow(CliUsageError);
      expect(() => parseCliArgs(["perma", ...args, subcommand])).toThrow(/--name/);
      expect(parseCliArgs(["perma", ...args, `./${subcommand}`])).toMatchObject({
        kind: "perma", directory: `./${subcommand}`, workspaceName: "app",
      });
    }
  });
});

describe("local workspace routing", () => {
  it("uses the sanitized canonical basename even through a junction or symlink", async () => {
    const root = await workspaceRoot();
    const target = path.join(root, "My App!");
    await writeWorkspaceFile(target, FILE, "export const example = true;");
    const link = path.join(root, "shortcut");
    await createDirEscapeLink(target, link);
    const dispatcher = await createMcpDispatcher(link);
    expect(dispatcher.workspaceName).toBe("My-App");
    for (const args of [undefined, {}]) {
      expect(await call(dispatcher, TOOL_NAME_WORKSPACES, args)).toEqual({
        jsonrpc: JSON_RPC_VERSION,
        id: TOOL_NAME_WORKSPACES,
        result: { content: [{ type: "text", text: "workspaces (1):\nMy-App" }] },
      });
    }
    await expect(createMcpDispatcher(root, { workspaceName: "bad name" })).rejects.toThrow();
  });

  it("accepts only omitted or empty arguments for workspaces", async () => {
    const dispatcher = await createMcpDispatcher(await workspaceRoot());
    for (const args of [null, [], false, "bad", { workspace: "workspace" }, { path: FILE }]) {
      expect(await call(dispatcher, TOOL_NAME_WORKSPACES, args)).toMatchObject({
        error: { code: INVALID_PARAMS, message: "Invalid params" },
      });
    }
  });

  it.each(FILE_CALLS)("validates the selector and preserves $name output", async ({ name, args }) => {
    const root = await workspaceRoot();
    if (name === "git_diff") {
      await initGitRepo(root);
    }
    await writeWorkspaceFile(root, FILE, "export const example = true;");
    const dispatcher = await createMcpDispatcher(root, { workspaceName: "Api" });
    const baseline = await call(dispatcher, name, args);
    expect(baseline).toHaveProperty("result.content");
    expect(baseline).not.toHaveProperty("result.isError");
    expect(await call(dispatcher, name, { ...args, workspace: "aPI" })).toEqual(baseline);
    expect(await call(dispatcher, name, { ...args, workspace: "Docs" })).toMatchObject({
      result: {
        isError: true,
        content: [{ type: "text", text: 'Workspace "Docs" is not latched. Active workspaces: Api.' }],
      },
    });
    for (const workspace of [...INVALID_NAMES, null, false, ONE, [], {}]) {
      expect(await call(dispatcher, name, { ...args, workspace })).toMatchObject({
        error: { code: INVALID_PARAMS },
      });
    }
  });
});
