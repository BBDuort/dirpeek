import { describe, expect, it } from "vitest";
import { parseCliArgs } from "../src/cli/args.js";
import {
  COMMAND_SERVE,
  FLAG_HELP_LONG,
  FLAG_HELP_SHORT,
  FLAG_PORT,
  FLAG_PUBLIC_URL,
  FLAG_REVEAL,
  FLAG_ROTATE,
  FLAG_STICKY,
} from "../src/cli/constants.js";
import { CliUsageError } from "../src/cli/errors.js";
import { runCli } from "../src/cli/run.js";
import { LOCAL_MCP_EPHEMERAL_PORT, LOCAL_MCP_MAX_PORT } from "../src/temp/constants.js";
import { ONE } from "../src/constants.js";
import { captureTerminal } from "./serveHelpers.js";

const EXAMPLE_URL = "https://my-box.ts.net";
const EXAMPLE_PORT = 8787;
const PASTED_SECRET = "pasted-secret";
const DIRECTORY = "./project";

describe("serve arguments", () => {
  it("defaults to a fresh token and an OS-assigned port", () => {
    expect(parseCliArgs([COMMAND_SERVE])).toEqual({
      kind: COMMAND_SERVE,
      port: LOCAL_MCP_EPHEMERAL_PORT,
      sticky: false,
      rotate: false,
      reveal: false,
    });
  });

  it("parses options around the directory and preserves the proxy path", () => {
    expect(parseCliArgs([
      COMMAND_SERVE, FLAG_PORT, String(LOCAL_MCP_MAX_PORT), DIRECTORY,
      FLAG_ROTATE, FLAG_STICKY, FLAG_REVEAL, FLAG_PUBLIC_URL, `${EXAMPLE_URL}/api///`,
    ])).toEqual({
      kind: COMMAND_SERVE, port: LOCAL_MCP_MAX_PORT, directory: DIRECTORY,
      publicUrl: `${EXAMPLE_URL}/api`, rotate: true, sticky: true, reveal: true,
    });
  });

  it.each([
    EXAMPLE_URL, "http://127.0.0.1:8787", "http://localhost:8787", "http://[::1]:8787",
  ])("accepts equals syntax for %s", (base) => {
    expect(parseCliArgs([
      COMMAND_SERVE, `${FLAG_PORT}=0${EXAMPLE_PORT}`, `${FLAG_PUBLIC_URL}=${base}/`,
    ])).toMatchObject({ publicUrl: base, port: EXAMPLE_PORT });
  });

  it.each(["", "-1", "1.1", "2e3", "NaN", "+42", "0x50", " 42", "42 ", String(LOCAL_MCP_MAX_PORT + ONE)])(
    "rejects non-decimal or out-of-range port %j", (value) => {
      expect(() => parseCliArgs([COMMAND_SERVE, FLAG_PORT, value])).toThrow(CliUsageError);
      expect(() => parseCliArgs([COMMAND_SERVE, `${FLAG_PORT}=${value}`])).toThrow(CliUsageError);
    },
  );

  it("rejects missing values, unsupported options, rotation alone and extra directories", () => {
    for (const args of [
      [FLAG_PORT], [FLAG_PUBLIC_URL], [FLAG_ROTATE], ["--host", "0.0.0.0"], ["one", "two"],
    ]) {
      expect(() => parseCliArgs([COMMAND_SERVE, ...args])).toThrow(CliUsageError);
    }
    expect(() => parseCliArgs([COMMAND_SERVE, FLAG_ROTATE])).toThrow(FLAG_STICKY);
  });

  it.each([
    "http://example.com", "http://0.0.0.0", "http://localhost.example.org",
    "http://127.1", "http://[::2]", "wss://example.com", "https:///broken",
    "https://host:65536", "https://host?", "https://host#", "https://host/mcp",
    "https://host/prefix/MCP/", "https://host/abc/%6dcp/pasted-secret",
    "https://host/%2Fmcp%2Fpasted-secret", "https://host/mcp/../pasted-secret",
    "https://host/mcp/pasted-secret", "https://host?token=pasted-secret",
    "https://host#pasted-secret", "https://user:pasted-secret@host", "https://pasted-secret@host",
    "https://host/%ZZ", "https://host\\pasted-secret", "pasted-secret",
  ])("rejects unsafe bases without echoing credentials (%#)", (url) => {
    const parse = () => parseCliArgs([COMMAND_SERVE, FLAG_PUBLIC_URL, url]);
    expect(parse).toThrow(CliUsageError);
    expect(parse).not.toThrow(PASTED_SECRET);
  });

  it("presents all three modes and both help spellings", async () => {
    for (const args of [[], [FLAG_HELP_LONG]]) {
      const { io, output } = captureTerminal();
      await runCli(args, { io });
      for (const name of ["temp", "perma", COMMAND_SERVE]) {
        expect(output()).toContain(`dirpeek ${name}`);
      }
    }
    for (const flag of [FLAG_HELP_LONG, FLAG_HELP_SHORT]) {
      const args = [COMMAND_SERVE, flag];
      expect(parseCliArgs(args)).toEqual({ kind: "serve_help" });
      const { io, output } = captureTerminal();
      await runCli(args, { io });
      for (const option of [FLAG_PORT, FLAG_PUBLIC_URL, FLAG_ROTATE, FLAG_STICKY, FLAG_REVEAL]) {
        expect(output()).toContain(option);
      }
    }
  });
});
