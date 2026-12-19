/** Escapes pipes and collapses newlines for Markdown table cells. */
export const escapeTableCell = (value: string): string =>
  value
    .replaceAll("|", "\\|")
    .replaceAll(/\r?\n+/gu, " ")
    .trim();

/** Returns true when a trimmed line closes an active CommonMark code fence. */
export const isClosingFenceLine = (
  trimmed: string,
  fenceChar: string,
  fenceLength: number
): boolean =>
  trimmed.length >= fenceLength && trimmed === fenceChar.repeat(trimmed.length);
