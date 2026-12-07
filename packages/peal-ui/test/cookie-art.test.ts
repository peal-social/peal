import { describe, expect, it } from "@effect/vitest";
import { exitMs, frameOf, gridSize } from "../src/lib/site/consent/cookie-art";
import type { ArtState } from "../src/lib/site/consent/cookie-art";

const states: readonly ArtState[] = ["allow", "allowed", "baking", "idle", "refuse", "refused"];

const times = Array.from({ length: 60 }, (_, index) => index * 25);

describe("the pixel cookie", () => {
  it("keeps every cell inside the grid, one per place", () => {
    for (const state of states) {
      for (const time of times) {
        const cells = frameOf(state, time);
        const places = new Set(cells.map(({ x, y }) => y * gridSize + x));

        expect(places.size).toBe(cells.length);

        for (const { x, y } of cells) {
          expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true);
          expect(x >= 0 && x < gridSize && y >= 0 && y < gridSize).toBe(true);
        }
      }
    }
  });

  it("ends both exits empty after the same time, and neither sooner", () => {
    for (const exit of ["allowed", "refused"] as const) {
      expect(frameOf(exit, 0).length).toBeGreaterThan(0);
      expect(frameOf(exit, exitMs - 100).length).toBeGreaterThan(0);
      expect(frameOf(exit, exitMs)).toStrictEqual([]);
      expect(frameOf(exit, exitMs + 500)).toStrictEqual([]);
    }
  });
});
