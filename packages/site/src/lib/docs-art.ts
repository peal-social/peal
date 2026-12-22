import art from "./docs-art.json" with { type: "json" };

/** Same ramp and tones as the app's sign-in artwork (`AuthAsciiCanvas.ts`). */
const GLYPH_RAMP = " ·.:;-~==++***##";

const ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const COLUMNS = 60;

const artTones = ["silver", "blue", "lavender", "gold"] as const;

interface ArtLayer {
  readonly text: string;
  readonly tone: (typeof artTones)[number];
}

const fieldById = new Map<string, string>(Object.entries(art));

/**
 * One text layer per tone. Stacked, they form a page's header artwork.
 * Each character of the stored field holds a brightness (0 to 15) and a tone (0 to 3).
 */
export const artLayersFor = (pageId: string): readonly ArtLayer[] => {
  const field = fieldById.get(pageId);

  if (field === undefined) {
    return [];
  }

  const cells = Array.from(field, (char) => ALPHABET.indexOf(char));

  return artTones.map((tone, toneIndex) => {
    const rows: string[] = [];

    for (let start = 0; start < cells.length; start += COLUMNS) {
      rows.push(
        cells
          .slice(start, start + COLUMNS)
          .map((cell) =>
            cell % 4 === toneIndex
              ? (GLYPH_RAMP[Math.floor(cell / 4)] ?? " ")
              : " "
          )
          .join("")
          .trimEnd()
      );
    }

    return { text: rows.join("\n"), tone };
  });
};
