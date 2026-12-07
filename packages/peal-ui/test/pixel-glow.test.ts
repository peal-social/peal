// The pixel glow's geometry, which the site's canvas and the emails' art
// share: what a change here moves, both show.
import { describe, expect, it } from "@effect/vitest";
import { layouts, litCellsOf, loopedMomentAt, momentAt } from "../src/lib/pixel-glow";
import type { GlowMoment } from "../src/lib/pixel-glow";

const width = 600;

const height = 90;

const cells = {
  band: litCellsOf(width, height, layouts.band),
  hero: litCellsOf(width, height, layouts.hero),
};

const numbersOf = ({ beat, fast, slow }: GlowMoment) => [Math.sin(beat), ...fast, ...slow];

describe("the cells a layout's glows reach", () => {
  it("leave the left of the hero, where the headline is, clear", () => {
    expect(cells.hero.filter(({ column, glow }) => column < 60 && glow !== 3)).toStrictEqual([]);
  });
});

// How fast a layer moves, a second into the motion.
const speedOf = (layer: "fast" | "slow", momentOf: (seconds: number) => GlowMoment) => {
  const [x, y] = momentOf(1)[layer];
  const [nextX, nextY] = momentOf(1.001)[layer];

  return Math.hypot(nextX - x, nextY - y) / 0.001;
};

describe(loopedMomentAt, () => {
  it("ends where it started", () => {
    const end = numbersOf(loopedMomentAt(4.8, 4.8, 2));

    for (const [index, start] of numbersOf(loopedMomentAt(0, 4.8, 2)).entries()) {
      expect(end[index]).toBeCloseTo(start, 12);
    }
  });

  it("moves each layer as fast as the site does", () => {
    for (const layer of ["fast", "slow"] as const) {
      expect(speedOf(layer, (seconds) => loopedMomentAt(seconds, 4.8, 2))).toBeCloseTo(
        speedOf(layer, momentAt),
        4,
      );
    }
  });
});
