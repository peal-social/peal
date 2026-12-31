import type { AnimationOptions, DOMKeyframesDefinition } from "motion";
import { animate } from "motion";

/** The reader asked for less motion. Ask at the moment something moves, because it can change. */
export const prefersStill = (): boolean =>
  globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Plays an animation, or goes straight to its last frame when the reader asked for less motion. The
 * controls it returns finish either way, so what waits for the end always runs.
 */
export const play = (
  target: Element | Element[],
  keyframes: DOMKeyframesDefinition,
  options: AnimationOptions = {}
): ReturnType<typeof animate> =>
  animate(
    target,
    keyframes,
    prefersStill() ? { delay: 0, duration: 0, repeat: 0 } : options
  );
