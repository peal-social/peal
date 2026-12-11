import type { Content } from "./Content.ts";

/** The longest first line the index keeps, in UTF-16 units: a calendar cell's worth. */
export const maxFirstLine = 120;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// What ends a line: CR LF, CR, LF, NEL, and the line and paragraph separators.
const lineBreak = /\r\n|[\r\n\u0085\u2028\u2029]/u;
// Characters that show nothing on their own: zero-width spaces and joiners, the word joiner, the BOM.
const invisible = /\u200B|\u200C|\u200D|\u2060|\uFEFF/gu;

/** The longest run of whole `pieces`, from the first, of at most `maxFirstLine` units. */
const cutTo = (pieces: Iterable<string>): string => {
  let cut = "";
  for (const piece of pieces) {
    if (cut.length + piece.length > maxFirstLine) break;
    cut += piece;
  }
  return cut;
};

/**
 * What a post's row shows of its text: the first line of its first part
 * that shows something (a line of only zero-width characters shows
 * nothing), its runs of spaces made one, cut to `maxFirstLine` UTF-16
 * units between two characters as people see them, so never inside an
 * emoji; a first character longer than that alone is cut between code
 * points. Null for a first part with no text, as one showing only files.
 */
export const firstLineOf = (content: Content): string | null => {
  const line = (content.parts[0]?.text ?? "")
    .split(lineBreak)
    .map((each) => each.replace(/\s+/gu, " ").trim())
    .find((each) => each.replace(invisible, "").trim() !== "");
  if (line === undefined) return null;
  if (line.length <= maxFirstLine) return line;
  const cut = cutTo(Array.from(graphemes.segment(line), ({ segment }) => segment)).trimEnd();
  return cut !== "" ? cut : cutTo(line);
};
