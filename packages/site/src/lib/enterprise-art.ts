import type { AnimationOptions, DOMKeyframesDefinition } from "motion";
import { animate, inView } from "motion";

import { play, prefersStill } from "./motion.ts";

interface Move {
  readonly keyframes: DOMKeyframesDefinition;
  readonly options: AnimationOptions;
}

/** The `ease` keyword of CSS, which Motion has no name for. */
const EASE = [0.25, 0.1, 0.25, 1] as const;

const fade = (duration: number): Move => ({
  keyframes: { opacity: [0, 1] },
  options: { duration, ease: EASE },
});

const pop = (duration: number): Move => ({
  keyframes: {
    opacity: [0, 1, 1],
    transform: ["scale(0.6)", "scale(1.12)", "scale(1)"],
  },
  options: { duration, ease: "easeOut", times: [0, 0.6, 1] },
});

/** How each part of a picture arrives. A part names its move in `data-wake`. */
const moves: ReadonlyMap<string, Move> = new Map([
  ["check", pop(0.35)],
  [
    "comet",
    {
      keyframes: { strokeDashoffset: [16, -100] },
      options: { duration: 1.1, ease: [0.45, 0, 0.3, 1] },
    },
  ],
  [
    "enter",
    {
      keyframes: { height: ["0px", "45px"], opacity: [0, 1] },
      options: { duration: 0.55, ease: [0.3, 0, 0.2, 1] },
    },
  ],
  [
    "flow",
    {
      keyframes: { transform: ["scaleX(0)", "scaleX(1)"] },
      options: { duration: 0.9, ease: [0.45, 0, 0.3, 1] },
    },
  ],
  ["glow", fade(0.6)],
  [
    "grow",
    {
      keyframes: { transform: ["scaleY(0)", "scaleY(1)"] },
      options: { duration: 0.6, ease: [0.45, 0, 0.25, 1] },
    },
  ],
  [
    "key",
    {
      keyframes: {
        transform: ["translateY(0px) scale(1)", "translateY(-4px) scale(1.18)"],
      },
      options: { duration: 0.6, ease: [0.3, 0, 0.2, 1.3] },
    },
  ],
  ["light", fade(0.3)],
  [
    "line",
    {
      keyframes: {
        opacity: [0, 1],
        transform: ["translateY(3px)", "translateY(0px)"],
      },
      options: { duration: 0.3, ease: EASE },
    },
  ],
  ["pop", pop(0.6)],
  [
    "row",
    {
      keyframes: { opacity: [0, 1, 1, 0] },
      options: { duration: 0.9, ease: EASE, times: [0, 4 / 9, 5 / 9, 1] },
    },
  ],
  [
    "sweep",
    {
      keyframes: { opacity: [0, 1, 1, 0] },
      options: { ease: "linear", times: [0, 0, 1, 1] },
    },
  ],
]);

const seconds = (value: string | undefined): number =>
  Number(value ?? 0) / 1000;

/** Writes a line out one letter at a time. */
const type = (element: HTMLElement): void => {
  const text = element.textContent;

  animate(0, text.length, {
    duration: text.length * 0.016,
    ease: "linear",
    onUpdate: (length) => {
      element.textContent = text.slice(0, Math.ceil(length));
    },
  });
};

/** `data-at` is when a part starts, and `data-for` how long it takes if not the usual time. */
const wakePart = (part: HTMLElement): void => {
  const { at, for: length, wake: name = "" } = part.dataset;
  const move = moves.get(name);

  if (move === undefined) {
    return;
  }

  play(part, move.keyframes, {
    ...move.options,
    delay: seconds(at),
    ...(length !== undefined && { duration: seconds(length) }),
  });
};

/** Only runs when motion is allowed. */
const wake = (picture: HTMLElement): void => {
  picture.dataset["art"] = "playing";

  for (const part of picture.querySelectorAll<HTMLElement>("[data-wake]")) {
    wakePart(part);
  }

  for (const line of picture.querySelectorAll<HTMLElement>("[data-type]")) {
    type(line);
  }
};

/**
 * Turns the pictures gray, and lights each one once, when half of it is in view. They are drawn
 * lit, so they stay lit without a script or without motion.
 */
export const wakePictures = (): void => {
  if (prefersStill()) {
    return;
  }

  for (const picture of document.querySelectorAll<HTMLElement>("[data-art]")) {
    picture.dataset["art"] = "ready";
    inView(
      picture,
      () => {
        wake(picture);
      },
      { amount: 0.5 }
    );
  }
};
