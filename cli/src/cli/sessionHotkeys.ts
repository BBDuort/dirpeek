import { ONE, UTF8_ENCODING, ZERO } from "../constants.js";
import {
  ANSI_BELL_CHAR,
  ANSI_CSI_FINAL_MAX_CODE,
  ANSI_CSI_FINAL_MIN_CODE,
  ANSI_CSI_PREFIX,
  ANSI_ESCAPE_CHAR,
  ANSI_OSC_PREFIX,
  ANSI_SS3_PREFIX,
  ANSI_SS3_SEQUENCE_LENGTH,
  ANSI_ST_SEQUENCE,
  BRACKETED_PASTE_END,
  BRACKETED_PASTE_START,
  ESCAPE_SEQUENCE_TIMEOUT_MS,
  HOTKEY_COPY_LOWER,
  HOTKEY_COPY_UPPER,
  HOTKEY_CTRL_C,
  HOTKEY_REVEAL_LOWER,
  HOTKEY_REVEAL_UPPER,
  HOTKEY_SINGLE_CHAR_LENGTH,
  MAX_ESCAPE_SEQUENCE_LENGTH,
} from "./constants.js";

export interface RawModeCapableStream extends NodeJS.ReadableStream {
  isRaw?: boolean;
  readableFlowing?: boolean | null;
  setRawMode?: (mode: boolean) => unknown;
}

export interface SessionHotkeyHandlers {
  readonly stdin: NodeJS.ReadableStream;
  readonly onCopy: () => void;
  readonly onReveal: () => void;
  readonly onInterrupt: () => void;
}

export type SessionHotkeyDetach = () => void;

function hasCsiFinalByte(sequence: string): boolean {
  for (
    let index = ANSI_CSI_PREFIX.length;
    index < sequence.length;
    index += ONE
  ) {
    const code = sequence.charCodeAt(index);
    if (code >= ANSI_CSI_FINAL_MIN_CODE && code <= ANSI_CSI_FINAL_MAX_CODE) {
      return true;
    }
  }
  return false;
}

function isOscTerminated(sequence: string): boolean {
  return (
    sequence.includes(ANSI_BELL_CHAR) || sequence.includes(ANSI_ST_SEQUENCE)
  );
}

function retainPasteEndTail(text: string): string {
  const maxTail = BRACKETED_PASTE_END.length - ONE;
  if (text.length <= maxTail) {
    return text;
  }
  return text.slice(text.length - maxTail);
}

export function attachSessionHotkeys(
  handlers: SessionHotkeyHandlers,
): SessionHotkeyDetach {
  const rawStream = handlers.stdin as RawModeCapableStream;
  const hasRawMode = typeof rawStream.setRawMode === "function";
  const previousRawMode = Boolean(rawStream.isRaw);
  const wasFlowing = rawStream.readableFlowing === true;
  let rawModeEnabled = false;
  let detached = false;
  let inBracketedPaste = false;
  let pasteTailBuffer = "";
  let escapeBuffer = "";
  let escapeTimer: ReturnType<typeof setTimeout> | null = null;

  const clearEscapeTimer = (): void => {
    if (escapeTimer !== null) {
      clearTimeout(escapeTimer);
      escapeTimer = null;
    }
  };

  const resetParserState = (): void => {
    clearEscapeTimer();
    inBracketedPaste = false;
    pasteTailBuffer = "";
    escapeBuffer = "";
  };

  if (hasRawMode && rawStream.setRawMode !== undefined) {
    try {
      rawStream.setRawMode(true);
      rawModeEnabled = true;
    } catch {
      rawModeEnabled = false;
    }
  }

  const enterBracketedPaste = (afterStart: string): void => {
    const endIndex = afterStart.indexOf(BRACKETED_PASTE_END);
    if (endIndex !== -ONE) {
      inBracketedPaste = false;
      pasteTailBuffer = "";
      return;
    }
    inBracketedPaste = true;
    pasteTailBuffer = retainPasteEndTail(afterStart);
  };

  const handleData = (chunk: Buffer | string): void => {
    const text =
      typeof chunk === "string" ? chunk : chunk.toString(UTF8_ENCODING);
    if (text.length === ZERO) {
      return;
    }

    if (text.includes(HOTKEY_CTRL_C)) {
      resetParserState();
      handlers.onInterrupt();
      return;
    }

    if (inBracketedPaste) {
      const combinedPaste = `${pasteTailBuffer}${text}`;
      const endIndex = combinedPaste.indexOf(BRACKETED_PASTE_END);
      if (endIndex !== -ONE) {
        inBracketedPaste = false;
        pasteTailBuffer = "";
      } else {
        pasteTailBuffer = retainPasteEndTail(combinedPaste);
      }
      return;
    }

    const startInTextIndex = text.indexOf(BRACKETED_PASTE_START);
    if (escapeBuffer.length === ZERO && startInTextIndex !== -ONE) {
      enterBracketedPaste(
        text.slice(startInTextIndex + BRACKETED_PASTE_START.length),
      );
      return;
    }

    if (escapeBuffer.length > ZERO || text.startsWith(ANSI_ESCAPE_CHAR)) {
      clearEscapeTimer();
      const combined = `${escapeBuffer}${text}`;
      escapeBuffer = "";

      const startIndex = combined.indexOf(BRACKETED_PASTE_START);
      if (startIndex !== -ONE) {
        enterBracketedPaste(
          combined.slice(startIndex + BRACKETED_PASTE_START.length),
        );
        return;
      }

      if (combined === ANSI_ESCAPE_CHAR) {
        escapeBuffer = combined;
        escapeTimer = setTimeout(() => {
          escapeTimer = null;
          escapeBuffer = "";
        }, ESCAPE_SEQUENCE_TIMEOUT_MS);
        if (typeof escapeTimer.unref === "function") {
          escapeTimer.unref();
        }
        return;
      }

      if (combined.startsWith(ANSI_CSI_PREFIX)) {
        if (
          !hasCsiFinalByte(combined) &&
          combined.length < MAX_ESCAPE_SEQUENCE_LENGTH
        ) {
          escapeBuffer = combined;
        }
        return;
      }

      if (combined.startsWith(ANSI_SS3_PREFIX)) {
        if (combined.length < ANSI_SS3_SEQUENCE_LENGTH) {
          escapeBuffer = combined;
        }
        return;
      }

      if (combined.startsWith(ANSI_OSC_PREFIX)) {
        if (
          !isOscTerminated(combined) &&
          combined.length < MAX_ESCAPE_SEQUENCE_LENGTH
        ) {
          escapeBuffer = combined;
        }
        return;
      }

      return;
    }

    if (text.length !== HOTKEY_SINGLE_CHAR_LENGTH) {
      return;
    }

    if (text === HOTKEY_COPY_LOWER || text === HOTKEY_COPY_UPPER) {
      handlers.onCopy();
      return;
    }
    if (text === HOTKEY_REVEAL_LOWER || text === HOTKEY_REVEAL_UPPER) {
      handlers.onReveal();
    }
  };

  const detach = (): void => {
    if (detached) {
      return;
    }
    detached = true;
    resetParserState();
    handlers.stdin.off("data", handleData);
    if (rawModeEnabled && rawStream.setRawMode !== undefined) {
      try {
        rawStream.setRawMode(previousRawMode);
      } catch {
        rawModeEnabled = false;
      }
      rawModeEnabled = false;
    }
    if (!wasFlowing && typeof handlers.stdin.pause === "function") {
      handlers.stdin.pause();
    }
  };

  try {
    handlers.stdin.on("data", handleData);
    if (typeof handlers.stdin.resume === "function") {
      handlers.stdin.resume();
    }
    return detach;
  } catch (error) {
    detach();
    throw error;
  }
}
