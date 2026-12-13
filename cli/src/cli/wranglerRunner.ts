import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { UTF8_ENCODING } from "../constants.js";
import { CLI_EXIT_ERROR } from "./constants.js";
import { CliConfigError } from "./errors.js";
import {
  ERROR_MESSAGE_WRANGLER_UNAVAILABLE,
  PACKAGE_JSON_FILE_NAME,
  STDIO_INHERIT,
  STDIO_PIPE,
  WRANGLER_BIN_KEY,
  WRANGLER_PACKAGE_JSON_SPECIFIER,
} from "./setupConstants.js";
import type {
  WranglerRunOptions,
  WranglerRunner,
  WranglerRunResult,
} from "./types.js";

function extractBinEntry(rawPackageJson: unknown): string | null {
  if (typeof rawPackageJson !== "object" || rawPackageJson === null) {
    return null;
  }
  const binField = (rawPackageJson as Record<string, unknown>)["bin"];
  if (typeof binField === "string") {
    return binField;
  }
  if (typeof binField === "object" && binField !== null) {
    const namedBin = (binField as Record<string, unknown>)[WRANGLER_BIN_KEY];
    if (typeof namedBin === "string") {
      return namedBin;
    }
  }
  return null;
}

function tryResolveWranglerFromAnchor(anchorPathOrUrl: string): string | null {
  try {
    const requireFromAnchor = createRequire(anchorPathOrUrl);
    const pkgJsonPath = requireFromAnchor.resolve(
      WRANGLER_PACKAGE_JSON_SPECIFIER,
    );
    const parsed: unknown = JSON.parse(
      fs.readFileSync(pkgJsonPath, UTF8_ENCODING),
    );
    const relativeBin = extractBinEntry(parsed);
    if (relativeBin === null) {
      return null;
    }
    const resolvedBin = path.resolve(path.dirname(pkgJsonPath), relativeBin);
    return fs.existsSync(resolvedBin) ? resolvedBin : null;
  } catch {
    return null;
  }
}

export function resolveWranglerEntrypoint(
  relayDir: string,
  moduleUrl: string = import.meta.url,
): string {
  const fromRelay = tryResolveWranglerFromAnchor(
    path.join(relayDir, PACKAGE_JSON_FILE_NAME),
  );
  if (fromRelay !== null) {
    return fromRelay;
  }

  const fromPackage = tryResolveWranglerFromAnchor(moduleUrl);
  if (fromPackage !== null) {
    return fromPackage;
  }

  throw new CliConfigError(ERROR_MESSAGE_WRANGLER_UNAVAILABLE);
}

function runSpawnedWrangler(
  entrypoint: string,
  options: WranglerRunOptions,
): Promise<WranglerRunResult> {
  const hasStdinInput = options.stdinInput !== undefined;
  const usesProcessStdio =
    !hasStdinInput &&
    options.io.stdin === process.stdin &&
    options.io.stdout === process.stdout &&
    options.io.stderr === process.stderr;

  if (options.mode === "interactive" && usesProcessStdio) {
    return new Promise<WranglerRunResult>((resolve, reject) => {
      const child = spawn(process.execPath, [entrypoint, ...options.args], {
        cwd: options.cwd,
        env: options.env,
        shell: false,
        stdio: STDIO_INHERIT,
      });

      child.once("error", (error) => {
        reject(error);
      });
      child.once("close", (code) => {
        resolve({
          exitCode: code ?? CLI_EXIT_ERROR,
          stdout: "",
          stderr: "",
        });
      });
    });
  }

  const inheritStdin =
    !hasStdinInput &&
    options.mode !== "capture" &&
    options.io.stdin === process.stdin;

  return new Promise<WranglerRunResult>((resolve, reject) => {
    const child = spawn(process.execPath, [entrypoint, ...options.args], {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      stdio: [
        inheritStdin ? STDIO_INHERIT : STDIO_PIPE,
        STDIO_PIPE,
        STDIO_PIPE,
      ],
    });

    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    const shouldForwardOutput = options.mode !== "capture";

    if (child.stdout !== null) {
      child.stdout.on("data", (chunk: Buffer | string) => {
        const text =
          typeof chunk === "string" ? chunk : chunk.toString(UTF8_ENCODING);
        stdoutChunks.push(text);
        if (shouldForwardOutput) {
          options.io.stdout.write(text);
        }
      });
    }

    if (child.stderr !== null) {
      child.stderr.on("data", (chunk: Buffer | string) => {
        const text =
          typeof chunk === "string" ? chunk : chunk.toString(UTF8_ENCODING);
        stderrChunks.push(text);
        if (shouldForwardOutput) {
          options.io.stderr.write(text);
        }
      });
    }

    let stdinPipeActive = false;
    const cleanupStdinForward = (): void => {
      if (stdinPipeActive && child.stdin !== null) {
        options.io.stdin.unpipe(child.stdin);
        stdinPipeActive = false;
      }
    };

    if (child.stdin !== null) {
      child.stdin.on("error", () => undefined);
      if (hasStdinInput) {
        child.stdin.end(options.stdinInput, UTF8_ENCODING);
      } else if (options.mode === "capture") {
        child.stdin.end();
      } else {
        stdinPipeActive = true;
        options.io.stdin.pipe(child.stdin);
      }
    }

    child.once("error", (error) => {
      cleanupStdinForward();
      reject(error);
    });

    child.once("close", (code) => {
      cleanupStdinForward();
      resolve({
        exitCode: code ?? CLI_EXIT_ERROR,
        stdout: stdoutChunks.join(""),
        stderr: stderrChunks.join(""),
      });
    });
  });
}

export function createDefaultWranglerRunner(
  moduleUrl: string = import.meta.url,
): WranglerRunner {
  return async (options: WranglerRunOptions): Promise<WranglerRunResult> => {
    const entrypoint = resolveWranglerEntrypoint(options.cwd, moduleUrl);
    return runSpawnedWrangler(entrypoint, options);
  };
}
