// The page's pixel art keeps the icon readable while its field flows:
// strokes stay lit, empty space stays empty, and the decode ends settled.
import { describe, expect, it } from "@effect/vitest";
import { decodeAt, flowAt, levelAt } from "../src/lib/pixel-flow.ts";

const dithers = [0.03, 0.25, 0.5, 0.75, 0.97];

describe("the page's pixel art", () => {
  it("keeps a full stroke at lavender or brighter whatever the field does", () => {
    for (const flow of [-1, -0.5, 0, 0.5, 1]) {
      for (const dither of dithers) {
        expect(levelAt(1, 1, flow, dither, 0)).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("leaves a cell far from the icon empty whatever the field does", () => {
    for (const flow of [-1, 0, 1]) {
      for (const dither of dithers) {
        expect(levelAt(0, 0, flow, dither, 0)).toBe(0);
      }
    }
  });

  it("keeps the field between -1 and 1", () => {
    for (let step = 0; step < 200; step += 1) {
      expect(Math.abs(flowAt(step % 17, step % 11, step / 7))).toBeLessThanOrEqual(1);
    }
  });

  it("settles every cell by the decode's end, the left ones first", () => {
    expect(decodeAt(0, 5, 30, 1)).toBe("settled");
    expect(decodeAt(29, 5, 30, 1)).toBe("settled");
    expect(decodeAt(29, 5, 30, 0.2)).toBe("blank");
    expect(decodeAt(0, 5, 30, 0.2)).not.toBe("blank");
  });
});
