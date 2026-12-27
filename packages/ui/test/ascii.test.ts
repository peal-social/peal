import { assert, describe, it } from "@effect/vitest";
import {
  addGlyph,
  coverCanvas,
  createGlyphBuckets,
  decodeAsciiGrid,
  drawGlyphBuckets,
  sampleAsciiGrid,
} from "../src/ascii/index.ts";

describe("@peal/ui ascii grids", () => {
  it("decodes cells and runs of empty cells, and stops at a run with no end", () => {
    // `R` is 17: level 1, tone 1.
    const { levels, tones } = decodeAsciiGrid("!2.RB!zz", 6);

    assert.deepStrictEqual([...levels], [0, 0, 1, 1, 0, 0]);
    assert.deepStrictEqual([...tones], [0, 0, 1, 0, 0, 0]);
  });

  it("never writes past the grid, and reads unknown characters as empty", () => {
    assert.deepStrictEqual([...decodeAsciiGrid("!9.BB", 4).levels], [0, 0, 0, 0]);
    assert.deepStrictEqual([...decodeAsciiGrid("é?B", 3).levels], [0, 0, 1]);
    assert.deepStrictEqual([...decodeAsciiGrid("!.B", 2).levels], [1, 0]);
  });

  it("samples between cells, with the nearest cell's colour", () => {
    const grid = { levels: Uint8Array.of(0, 10, 0, 10), tones: Uint8Array.of(1, 2, 1, 2) };
    const size = { cols: 2, rows: 2 };

    assert.deepStrictEqual(sampleAsciiGrid(grid, size, 0, 0), { level: 0, tone: 1 });
    assert.deepStrictEqual(sampleAsciiGrid(grid, size, 0.75, 0), { level: 7.5, tone: 2 });
  });

  it("covers a canvas that is wider or taller than the grid", () => {
    const size = { cols: 20, rows: 5 };

    assert.deepStrictEqual(coverCanvas(size, { cellAspect: 2, height: 100, width: 400 }), {
      drawHeight: 200,
      drawWidth: 400,
    });
    assert.deepStrictEqual(coverCanvas(size, { cellAspect: 2, height: 100, width: 100 }), {
      drawHeight: 100,
      drawWidth: 200,
    });
  });

  it("draws each glyph once, at its cell, in its bucket's colour", () => {
    const buckets = createGlyphBuckets(2, 4);
    addGlyph(buckets, { bucket: 1, cell: 3, level: 15 });
    addGlyph(buckets, { bucket: 9, cell: 0, level: 1 });

    const drawn: string[] = [];
    const context = {
      fillStyle: "",
      fillText(text: string, x: number, y: number) {
        drawn.push(`${String(this.fillStyle)} ${text} ${String(x)},${String(y)}`);
      },
    };

    drawGlyphBuckets(context, buckets, ["red", "blue"], 2, {
      cellHeight: 20,
      cellWidth: 10,
      dpr: 1,
      fontSize: 10,
      height: 40,
      offsetX: 0,
      offsetY: 0,
      width: 20,
    });

    assert.deepStrictEqual(drawn, ["blue # 15,30"]);
  });
});
