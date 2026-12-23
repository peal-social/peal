import { describe, expect, it } from "bun:test";

import type { AsciiFieldId } from "../src/lib/ascii-field-frames.ts";
import {
  ASCII_FIELD_CELLS,
  ASCII_FIELD_COLS,
  ASCII_FIELD_ENCODED,
  ASCII_FIELD_ROWS,
  decodeAsciiField,
} from "../src/lib/ascii-field-frames.ts";

const ALL_FIELD_IDS: readonly AsciiFieldId[] = [
  "converging-streams",
  "analytics-terrain",
  "orbital-wings",
  "diagonal-stream",
];

describe("unified infrastructure ASCII light-field decoding", () => {
  it("decodes every Nano Banana light-sculpture into bounded luminance and Peal stream tones", () => {
    for (const id of ALL_FIELD_IDS) {
      const decoded = decodeAsciiField(id);

      expect(decoded.id).toBe(id);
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
    const colStart = Math.floor(ASCII_FIELD_COLS * 0.34);
    const colEnd = Math.floor(ASCII_FIELD_COLS * 0.66);
    const rowStart = Math.floor(ASCII_FIELD_ROWS * 0.06);
    const rowEnd = Math.floor(ASCII_FIELD_ROWS * 0.34);
    const pocketCells = (colEnd - colStart) * (rowEnd - rowStart);

    for (const id of ["converging-streams", "analytics-terrain"] as const) {
      const decoded = decodeAsciiField(id);
      let occupied = 0;

      for (let row = rowStart; row < rowEnd; row += 1) {
        for (let col = colStart; col < colEnd; col += 1) {
          if ((decoded.levels[row * ASCII_FIELD_COLS + col] ?? 0) > 0) {
            occupied += 1;
          }
        }
      }

      expect(occupied / pocketCells).toBeLessThan(0.08);
    }

    // Orbital wings must keep the central radar aperture calm for CTA copy
    const wings = decodeAsciiField("orbital-wings");
    const apColStart = Math.floor(ASCII_FIELD_COLS * 0.4);
    const apColEnd = Math.floor(ASCII_FIELD_COLS * 0.6);
    const apRowStart = Math.floor(ASCII_FIELD_ROWS * 0.32);
    const apRowEnd = Math.floor(ASCII_FIELD_ROWS * 0.68);
    const apertureCells = (apColEnd - apColStart) * (apRowEnd - apRowStart);
    let apertureOccupied = 0;

    for (let row = apRowStart; row < apRowEnd; row += 1) {
      for (let col = apColStart; col < apColEnd; col += 1) {
        if ((wings.levels[row * ASCII_FIELD_COLS + col] ?? 0) > 0) {
          apertureOccupied += 1;
        }
      }
    }

    expect(apertureOccupied / apertureCells).toBeLessThan(0.08);
  });

  it("handles RLE gaps and malformed trailing tokens without throwing", () => {
    expect(ASCII_FIELD_ENCODED["converging-streams"].length).toBeGreaterThan(0);

    const decoded = decodeAsciiField("converging-streams", "!a.B!5", 20);

    expect(decoded.levels.length).toBe(20);
    expect(decoded.levels[9]).toBe(0);
    expect(decoded.levels[10]).toBe(1);
    expect(decoded.tones[10]).toBe(0);
    expect(decoded.levels[11]).toBe(0);
  });
});
