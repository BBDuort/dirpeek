import path from "node:path";
import { ROOT_RELATIVE_PATH } from "../constants.js";
import { createMcpDispatcher, type McpDispatcher } from "../mcp/dispatcher.js";
import { FILE_NOT_FOUND_CODE } from "./constants.js";
import { CliConfigError } from "./errors.js";
import { SERVE_DIRECTORY_ERROR } from "./serveConstants.js";
import type { LatchCommandOptions, ServeCommandOptions, TempCommandOptions } from "./types.js";

export async function createDispatcherForTarget(
  cwd: string,
  command: LatchCommandOptions | ServeCommandOptions | TempCommandOptions,
): Promise<McpDispatcher> {
  const root = path.resolve(cwd, command.directory ?? ROOT_RELATIVE_PATH);
  try {
    return await createMcpDispatcher(root, { workspaceName: command.workspaceName });
  } catch (error) {
    if (command.kind === "serve") {
      throw new CliConfigError(SERVE_DIRECTORY_ERROR);
    }
    if ((error as NodeJS.ErrnoException).code === FILE_NOT_FOUND_CODE) {
      throw new CliConfigError(`Target directory not found: ${root}`);
    }
    throw error;
  }
}
