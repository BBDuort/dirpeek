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
  UTF8_DECODER_LABEL,
  ZERO,
} from "../constants.js";
import { SecurityFenceError } from "../errors.js";

export function hasBinaryExtension(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === "") {
    return false;
  }
  return BINARY_FILE_EXTENSIONS.has(ext);
}

export function isBinaryBuffer(
  buffer: Uint8Array,
  isTruncatedSample?: boolean,
): boolean {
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
      byte === CONTROL_CHAR_TAB ||
      byte === CONTROL_CHAR_LF ||
      byte === CONTROL_CHAR_CR;
    const isControlBelowSpace =
      byte < CONTROL_CHAR_SPACE && !isAllowedWhitespace;
    const isCtrlBellOrBsOrFf =
      byte === CONTROL_CHAR_BEL ||
      byte === CONTROL_CHAR_BS ||
      byte === CONTROL_CHAR_FF;
    const isDelete = byte === CONTROL_CHAR_DEL;
    if (isControlBelowSpace || isCtrlBellOrBsOrFf || isDelete) {
      suspiciousCount += ONE;
    }
  }

  const stream = isTruncatedSample ?? buffer.byteLength > BINARY_SNIFF_BYTES;
  const decoder = new TextDecoder(UTF8_DECODER_LABEL, { fatal: true });
  try {
    decoder.decode(sample, { stream });
  } catch {
    return true;
  }

  return suspiciousCount / sample.byteLength > MAX_SUSPICIOUS_CONTROL_RATIO;
}

export async function assertTextFile(
  canonicalPath: string,
  relativePath: string,
): Promise<void> {
  if (hasBinaryExtension(relativePath) || hasBinaryExtension(canonicalPath)) {
    throw new SecurityFenceError(
      "BINARY_FILE",
      `Binary file extension is not readable: ${relativePath}`,
      relativePath,
    );
  }

  const handle = await fs.open(canonicalPath, "r");
  try {
    const probeLength = BINARY_SNIFF_BYTES + ONE;
    const buffer = Buffer.alloc(probeLength);
    const { bytesRead } = await handle.read(buffer, ZERO, probeLength, ZERO);
    const isTruncatedSample = bytesRead > BINARY_SNIFF_BYTES;
    const sample = buffer.subarray(
      ZERO,
      Math.min(bytesRead, BINARY_SNIFF_BYTES),
    );
    if (isBinaryBuffer(sample, isTruncatedSample)) {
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
