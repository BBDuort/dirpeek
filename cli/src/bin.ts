#!/usr/bin/env node
import { CLI_ARGV_START_INDEX, CLI_EXIT_ERROR } from "./cli/constants.js";
import { runCli } from "./cli/run.js";
import { NEWLINE_CHAR } from "./constants.js";

void runCli(process.argv.slice(CLI_ARGV_START_INDEX))
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Error: ${message}${NEWLINE_CHAR}`);
    process.exitCode = CLI_EXIT_ERROR;
  });
