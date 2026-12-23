import { describe, expect, it } from "bun:test";

import type { AsciiFieldId } from "../src/lib/ascii-field-frames.ts";
import {
  ASCII_FIELD_CELLS,
  ASCII_FIELD_COLS,
  ASCII_FIELD_ROWS,
  decodeAsciiField,
} from "../src/lib/ascii-field-frames.ts";

const ALL_FIELD_IDS: readonly AsciiFieldId[] = [
  "converging-streams",
  "analytics-terrain",
  "orbital-wings",
];

type Range = readonly [from: number, to: number];

/** How much of a part of the grid has a glyph. Ranges are shares of its width and height. */
const filledShare = (id: AsciiFieldId, x: Range, y: Range): number => {
  const [colStart, colEnd] = x.map((share) =>
    Math.floor(ASCII_FIELD_COLS * share)
  );

  const [rowStart = 0, rowEnd = 0] = y.map((share) =>
    Math.floor(ASCII_FIELD_ROWS * share)
  );

  const { levels } = decodeAsciiField(id);

  const cells = Array.from({ length: rowEnd - rowStart }, (_, index) => {
    const offset = (rowStart + index) * ASCII_FIELD_COLS;

    return [
      ...levels.subarray(offset + (colStart ?? 0), offset + (colEnd ?? 0)),
    ];
  }).flat();

  return cells.filter((level) => level > 0).length / cells.length;
};

describe("unified infrastructure ASCII light-field decoding", () => {
  it("decodes every Nano Banana light-sculpture into bounded luminance and Peal stream tones", () => {
    for (const id of ALL_FIELD_IDS) {
      const decoded = decodeAsciiField(id);

      expect(decoded.levels.length).toBe(ASCII_FIELD_CELLS);
      expect(decoded.tones.length).toBe(ASCII_FIELD_CELLS);

      let activeCells = 0;

      for (let index = 0; index < ASCII_FIELD_CELLS; index += 1) {
        const level = decoded.levels[index] ?? 0;
        const tone = decoded.tones[index] ?? 0;

        expect(level).toBeGreaterThanOrEqual(0);
        expect(level).toBeLessThanOrEqual(15);
        expect(tone).toBeGreaterThanOrEqual(0);
        expect(tone).toBeLessThanOrEqual(3);

        if (level > 0) {
          activeCells += 1;
        }
      }

      expect(activeCells).toBeGreaterThan(ASCII_FIELD_CELLS * 0.25);
      expect(activeCells).toBeLessThan(ASCII_FIELD_CELLS * 0.72);
    }
  });

  it("preserves open upper-center negative space on horizon fields and open center aperture on orbital wings", () => {
    // The hero's heading sits in this part of the horizon fields.
    for (const id of ["converging-streams", "analytics-terrain"] as const) {
      expect(filledShare(id, [0.34, 0.66], [0.06, 0.34])).toBeLessThan(0.08);
    }

    // The closing call's text sits in the middle of the wings.
    expect(filledShare("orbital-wings", [0.4, 0.6], [0.32, 0.68])).toBeLessThan(
      0.08
    );
  });
});
