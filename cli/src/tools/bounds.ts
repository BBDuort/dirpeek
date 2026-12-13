export function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined) {
    return fallback;
  }
  const floored = Math.floor(value);
  return Math.min(max, Math.max(min, floored));
}
