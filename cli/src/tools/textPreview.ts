import {
  ONE,
  PREVIEW_HALF_DIVISOR,
  UTF16_HIGH_SURROGATE_MAX,
  UTF16_HIGH_SURROGATE_MIN,
  UTF16_LOW_SURROGATE_MAX,
  UTF16_LOW_SURROGATE_MIN,
  ZERO,
} from "../constants.js";

export interface ClippedLinePreview {
  readonly text: string;
  readonly truncated: boolean;
}

function isHighSurrogate(codeUnit: number): boolean {
  return (
    codeUnit >= UTF16_HIGH_SURROGATE_MIN &&
    codeUnit <= UTF16_HIGH_SURROGATE_MAX
  );
}

function isLowSurrogate(codeUnit: number): boolean {
  return (
    codeUnit >= UTF16_LOW_SURROGATE_MIN &&
    codeUnit <= UTF16_LOW_SURROGATE_MAX
  );
}

export function trimTrailingHighSurrogate(text: string): string {
  if (
    text.length > ZERO &&
    isHighSurrogate(text.charCodeAt(text.length - ONE))
  ) {
    return text.slice(ZERO, text.length - ONE);
  }
  return text;
}

export function trimLeadingLowSurrogate(text: string): string {
  if (text.length > ZERO && isLowSurrogate(text.charCodeAt(ZERO))) {
    return text.slice(ONE);
  }
  return text;
}

export function clipLineByCharLimit(
  line: string,
  maxChars: number,
  marker: string,
  focusOffset?: number,
): ClippedLinePreview {
  if (line.length <= maxChars) {
    return { text: line, truncated: false };
  }
  if (maxChars <= marker.length) {
    return {
      text: trimTrailingHighSurrogate(marker.slice(ZERO, maxChars)),
      truncated: true,
    };
  }

  const singleMarkerBudget = maxChars - marker.length;
  if (focusOffset === undefined || focusOffset < singleMarkerBudget) {
    const prefix = trimTrailingHighSurrogate(
      line.slice(ZERO, singleMarkerBudget),
    );
    return {
      text: `${prefix}${marker}`,
      truncated: true,
    };
  }

  const dualMarkerBudget = maxChars - PREVIEW_HALF_DIVISOR * marker.length;
  if (dualMarkerBudget <= ZERO) {
    const prefix = trimTrailingHighSurrogate(
      line.slice(ZERO, singleMarkerBudget),
    );
    return {
      text: `${prefix}${marker}`,
      truncated: true,
    };
  }

  const halfWindow = Math.floor(dualMarkerBudget / PREVIEW_HALF_DIVISOR);
  const rawStart = Math.max(ZERO, focusOffset - halfWindow);
  const rawEnd = Math.min(line.length, rawStart + dualMarkerBudget);
  const adjustedStart = Math.max(ZERO, rawEnd - dualMarkerBudget);

  if (adjustedStart === ZERO) {
    const prefix = trimTrailingHighSurrogate(
      line.slice(ZERO, singleMarkerBudget),
    );
    return {
      text: `${prefix}${marker}`,
      truncated: true,
    };
  }

  const reachesEnd = rawEnd >= line.length;
  if (reachesEnd) {
    const tailStart = Math.max(ZERO, line.length - singleMarkerBudget);
    const tailSlice = trimLeadingLowSurrogate(line.slice(tailStart));
    return {
      text: `${marker}${tailSlice}`,
      truncated: true,
    };
  }

  const windowSlice = trimTrailingHighSurrogate(
    trimLeadingLowSurrogate(
      line.slice(adjustedStart, adjustedStart + dualMarkerBudget),
    ),
  );
  return {
    text: `${marker}${windowSlice}${marker}`,
    truncated: true,
  };
}

export function clipLineToByteBudget(
  line: string,
  marker: string,
  fitsBudget: (candidate: string) => boolean,
): string | null {
  if (!fitsBudget(marker)) {
    return null;
  }

  let low = ZERO;
  let high = line.length;
  let best = marker;

  while (low <= high) {
    const mid = Math.floor((low + high) / PREVIEW_HALF_DIVISOR);
    const prefix = trimTrailingHighSurrogate(line.slice(ZERO, mid));
    const candidate = `${prefix}${marker}`;
    if (fitsBudget(candidate)) {
      best = candidate;
      low = mid + ONE;
    } else {
      high = mid - ONE;
    }
  }

  return best;
}
