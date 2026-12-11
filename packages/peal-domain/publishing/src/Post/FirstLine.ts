import type { Content } from "./Content.ts";

/** The longest first line the index keeps, in UTF-16 units: a calendar cell's worth. */
export const maxFirstLine = 120;

// The same segmentation as the platforms' text rules (`Rules/PostText.ts`).
const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });

// What ends a line: CR LF, CR, LF, NEL, and the line and paragraph separators.
const lineBreak = /\r\n|[\r\n\u0085\u2028\u2029]/u;
// A run of control characters (NUL, DEL, the C1 controls…) and spaces: one space. Postgres
// keeps no NUL in a text column, and a control shows nothing a person can read.
const blank = /[\p{Cc}\s]+/gu;
// Characters that show nothing on their own: zero-width spaces and joiners, the word joiner,
// the BOM, the soft hyphen, the Hangul filler and the blank Braille pattern.
const invisible = /\u200B|\u200C|\u200D|\u2060|\uFEFF|\u00AD|\u3164|\u2800/gu;
const leadingInvisible = /^(?:\u200B|\u200C|\u200D|\u2060|\uFEFF|\u00AD|\u3164|\u2800|\s)+/u;

/** The longest run of whole `pieces`, from the first, of at most `maxFirstLine` units. */
const cutTo = (pieces: Iterable<string>): string => {
  let cut = "";
  for (const piece of pieces) {
    if (cut.length + piece.length > maxFirstLine) break;
    cut += piece;
  }
  return cut;
};

/** The line's characters as people see them, read only as far as the cut needs. */
function* graphemesOf(line: string): Generator<string> {
  for (const { segment } of graphemes.segment(line)) yield segment;
}

/** A post's first line, and whether it was cut to `maxFirstLine`. */
export interface FirstLine {
  readonly line: string;
  readonly cut: boolean;
}

/**
 * What a post's row shows of its text: the first line of its first part
 * that shows something (a line of only zero-width characters shows
 * nothing, and those it starts with are left out), its control characters
 * and runs of spaces made one space, cut to `maxFirstLine` UTF-16 units
 * between two characters as people see them, so never inside an emoji; a
 * first character longer than that alone is cut between code points.
 * None for a first part with no text, as one showing only files.
 */
export const firstLineWithCutOf = (content: Content): FirstLine | null => {
  const line = (content.parts[0]?.text ?? "")
    .toWellFormed()
    .split(lineBreak)
    .map((each) => each.replace(blank, " ").replace(leadingInvisible, "").trimEnd())
    .find((each) => each.replace(invisible, "").trim() !== "");
  if (line === undefined) return null;
  if (line.length <= maxFirstLine) return { line, cut: false };
  const cut = cutTo(graphemesOf(line)).trimEnd();
  return { line: cut !== "" ? cut : cutTo(line), cut: true };
};

/** The first line a post's row keeps (`firstLineWithCutOf`); null for a post with no text. */
export const firstLineOf = (content: Content): string | null =>
  firstLineWithCutOf(content)?.line ?? null;
