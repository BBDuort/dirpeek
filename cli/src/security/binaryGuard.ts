import fs from "node:fs/promises";
import path from "node:path";
import { BINARY_SNIFF_BYTES } from "@dirpeek/shared";
import {
  BINARY_FILE_EXTENSIONS,
  CONTROL_CHAR_BEL,
  CONTROL_CHAR_BS,
  CONTROL_CHAR_CR,
  CONTROL_CHAR_DEL,
  CONTROL_CHAR_FF,
  CONTROL_CHAR_LF,
  CONTROL_CHAR_SPACE,
  CONTROL_CHAR_TAB,
  MAX_SUSPICIOUS_CONTROL_RATIO,
  NULL_BYTE_CODE,
  ONE,
  UTF8_ASCII_MAX,
  UTF8_CONTINUATION_MASK,
  UTF8_CONTINUATION_VALUE,
  UTF8_MAX_TRAILING_CONTINUATION_BYTES,
  ZERO,
} from "../constants.js";
import { SecurityFenceError } from "../errors.js";

const utf8FatalDecoder = new TextDecoder("utf-8", { fatal: true });

export function hasBinaryExtension(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === "") {
    return false;
  }
  return BINARY_FILE_EXTENSIONS.has(ext);
}

function trimIncompleteTrailingUtf8(slice: Uint8Array): Uint8Array {
  let end = slice.byteLength;
  let checked = ZERO;
  while (end > ZERO && checked < UTF8_MAX_TRAILING_CONTINUATION_BYTES) {
    const byte = slice[end - ONE];
    if (byte === undefined) {
      break;
    }
    if (byte <= UTF8_ASCII_MAX) {
      return slice.subarray(ZERO, end);
    }
    if ((byte & UTF8_CONTINUATION_MASK) === UTF8_CONTINUATION_VALUE) {
      end -= ONE;
      checked += ONE;
      continue;
    }
    return slice.subarray(ZERO, end - ONE);
  }
  return slice.subarray(ZERO, end);
}

export function isBinaryBuffer(buffer: Uint8Array): boolean {
  if (buffer.byteLength === ZERO) {
    return false;
  }

  const sniffLength = Math.min(buffer.byteLength, BINARY_SNIFF_BYTES);
  const sample = buffer.subarray(ZERO, sniffLength);

  let suspiciousCount = ZERO;
  for (let index = ZERO; index < sample.byteLength; index += ONE) {
    const byte = sample[index];
    if (byte === undefined) {
      continue;
    }
    if (byte === NULL_BYTE_CODE) {
      return true;
    }
    const isAllowedWhitespace =
      byte === CONTROL_CHAR_TAB || byte === CONTROL_CHAR_LF || byte === CONTROL_CHAR_CR;
    const isControlBelowSpace = byte < CONTROL_CHAR_SPACE && !isAllowedWhitespace;
    const isCtrlBellOrBsOrFf =
      byte === CONTROL_CHAR_BEL || byte === CONTROL_CHAR_BS || byte === CONTROL_CHAR_FF;
    const isDelete = byte === CONTROL_CHAR_DEL;
    if (isControlBelowSpace || isCtrlBellOrBsOrFf || isDelete) {
      suspiciousCount += ONE;
    }
  }

  const decodeSlice =
    buffer.byteLength >= BINARY_SNIFF_BYTES ? trimIncompleteTrailingUtf8(sample) : sample;
  try {
    utf8FatalDecoder.decode(decodeSlice);
  } catch {
    return true;
  }

  return suspiciousCount / sample.byteLength > MAX_SUSPICIOUS_CONTROL_RATIO;
}

export async function assertTextFile(canonicalPath: string, relativePath: string): Promise<void> {
  if (hasBinaryExtension(relativePath) || hasBinaryExtension(canonicalPath)) {
    throw new SecurityFenceError(
      "BINARY_FILE",
      `Binary file extension is not readable: ${relativePath}`,
      relativePath,
    );
  }

  const handle = await fs.open(canonicalPath, "r");
  try {
    const buffer = Buffer.alloc(BINARY_SNIFF_BYTES);
    const { bytesRead } = await handle.read(buffer, ZERO, BINARY_SNIFF_BYTES, ZERO);
    if (isBinaryBuffer(buffer.subarray(ZERO, bytesRead))) {
      throw new SecurityFenceError(
        "BINARY_FILE",
        `Binary content detected in file: ${relativePath}`,
        relativePath,
      );
    }
  } finally {
    await handle.close();
  }
}
