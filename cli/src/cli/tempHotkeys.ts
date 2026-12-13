import { UTF8_ENCODING } from "../constants.js";
import {
  ANSI_ESCAPE_CHAR,
  HOTKEY_COPY_LOWER,
  HOTKEY_COPY_UPPER,
  HOTKEY_CTRL_C,
  HOTKEY_REVEAL_LOWER,
  HOTKEY_REVEAL_UPPER,
} from "./constants.js";

export interface RawModeCapableStream extends NodeJS.ReadableStream {
  isRaw?: boolean;
  setRawMode?: (mode: boolean) => unknown;
}

export interface TempHotkeyHandlers {
  readonly stdin: NodeJS.ReadableStream;
  readonly onCopy: () => void;
  readonly onReveal: () => void;
  readonly onInterrupt: () => void;
}

export type TempHotkeyDetach = () => void;

export function attachTempHotkeys(
  handlers: TempHotkeyHandlers,
): TempHotkeyDetach {
  const rawStream = handlers.stdin as RawModeCapableStream;
  const hasRawMode = typeof rawStream.setRawMode === "function";
  const previousRawMode = Boolean(rawStream.isRaw);
  let rawModeEnabled = false;
  let detached = false;

  if (hasRawMode && rawStream.setRawMode !== undefined) {
    try {
      rawStream.setRawMode(true);
      rawModeEnabled = true;
    } catch {
      rawModeEnabled = false;
    }
  }

  const handleData = (chunk: Buffer | string): void => {
    const text =
      typeof chunk === "string" ? chunk : chunk.toString(UTF8_ENCODING);

    if (text.includes(HOTKEY_CTRL_C)) {
      handlers.onInterrupt();
      return;
    }

    if (text.startsWith(ANSI_ESCAPE_CHAR)) {
      return;
    }

    for (const key of text) {
      if (key === HOTKEY_COPY_LOWER || key === HOTKEY_COPY_UPPER) {
        handlers.onCopy();
        continue;
      }
      if (key === HOTKEY_REVEAL_LOWER || key === HOTKEY_REVEAL_UPPER) {
        handlers.onReveal();
      }
    }
  };

  handlers.stdin.on("data", handleData);

  return () => {
    if (detached) {
      return;
    }
    detached = true;
    handlers.stdin.off("data", handleData);
    if (rawModeEnabled && rawStream.setRawMode !== undefined) {
      try {
        rawStream.setRawMode(previousRawMode);
      } catch {
        rawModeEnabled = false;
      }
      rawModeEnabled = false;
    }
    if (typeof handlers.stdin.pause === "function") {
      handlers.stdin.pause();
    }
  };
}
