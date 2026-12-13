import readline from "node:readline/promises";
import { UTF8_ENCODING } from "../constants.js";
import {
  CONFIRM_YES_LONG,
  CONFIRM_YES_SHORT,
  HOTKEY_CTRL_C,
  SIGNAL_SIGINT,
} from "./constants.js";
import type { CliIo } from "./types.js";

export type PromptLineResult =
  | { readonly cancelled: false; readonly value: string }
  | { readonly cancelled: true };

export type ConfirmationPromptResult = "yes" | "no" | "cancelled";

export interface InteractivePromptSession {
  ask(promptText: string): Promise<PromptLineResult>;
  close(): void;
}

function isTtyStream(stream: NodeJS.ReadableStream): boolean {
  return Boolean((stream as NodeJS.ReadStream).isTTY);
}

export function createInteractivePrompt(io: CliIo): InteractivePromptSession {
  const promptInterface = readline.createInterface({
    input: io.stdin,
    output: io.stdout,
    terminal: isTtyStream(io.stdin),
  });
  const lineIterator = promptInterface[Symbol.asyncIterator]();
  let aborted = false;
  let closed = false;

  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    io.stdin.off("data", handleStdinData);
    promptInterface.off(SIGNAL_SIGINT, handleSigint);
    promptInterface.close();
  };

  const triggerAbort = (): void => {
    if (aborted) {
      return;
    }
    aborted = true;
    close();
  };

  const handleSigint = (): void => {
    triggerAbort();
  };

  const handleStdinData = (chunk: Buffer | string): void => {
    const text =
      typeof chunk === "string" ? chunk : chunk.toString(UTF8_ENCODING);
    if (text.includes(HOTKEY_CTRL_C)) {
      triggerAbort();
    }
  };

  promptInterface.on(SIGNAL_SIGINT, handleSigint);
  io.stdin.on("data", handleStdinData);

  return {
    async ask(promptText: string): Promise<PromptLineResult> {
      if (aborted || closed) {
        return { cancelled: true };
      }
      io.stdout.write(promptText);
      try {
        const next = await lineIterator.next();
        if (aborted || next.done === true) {
          return { cancelled: true };
        }
        return {
          cancelled: false,
          value: next.value,
        };
      } catch {
        return { cancelled: true };
      }
    },
    close,
  };
}

export async function promptYesNoConfirmation(
  io: CliIo,
  promptText: string,
): Promise<ConfirmationPromptResult> {
  const prompt = createInteractivePrompt(io);
  try {
    const answerResult = await prompt.ask(promptText);
    if (answerResult.cancelled) {
      return "cancelled";
    }
    const normalized = answerResult.value.trim().toLowerCase();
    if (normalized === CONFIRM_YES_SHORT || normalized === CONFIRM_YES_LONG) {
      return "yes";
    }
    return "no";
  } finally {
    prompt.close();
  }
}
