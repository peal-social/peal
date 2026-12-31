import type { AnimationOptions, DOMKeyframesDefinition } from "motion";
import { cancelFrame, delay, frame, inView } from "motion";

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

/**
 * Calls `draw` on every frame with the time that passed, from 0 to 1. For numbers and letters,
 * which the browser can't animate by itself. Returns a function that stops it.
 */
export const overTime = (
  duration: number,
  draw: (progress: number) => void,
  wait = 0
): (() => void) => {
  let start: number | undefined;

  const tick = ({ timestamp }: { readonly timestamp: number }): void => {
    start ??= timestamp + wait * 1000;

    const progress = Math.min(1, (timestamp - start) / (duration * 1000));

    draw(Math.max(0, progress));

    if (progress === 1) {
      cancelFrame(tick);
    }
  };

  frame.update(tick, true);

  return () => {
    cancelFrame(tick);
  };
};

/** Lines that are being written, with the function that stops each one. */
const writing = new WeakMap<HTMLElement, () => void>();

/** Writes a line out one letter at a time. */
const type = (line: HTMLElement): void => {
  const { type: text = "" } = line.dataset;

  writing.get(line)?.();
  writing.set(
    line,
    overTime(text.length * 0.016, (progress) => {
      line.textContent = text.slice(0, Math.ceil(text.length * progress));
    })
  );
};

/** Changes a line at `data-at`, and again every `data-every`, to each text in `data-says`. */
const say = (line: HTMLElement): void => {
  const { at, every, says = "" } = line.dataset;

  for (const [index, text] of says.split("|").entries()) {
    delay(
      () => {
        line.textContent = text;
        play(
          line,
          {
            textShadow: [
              "0 0 18px rgb(255 255 255 / 1)",
              "0 0 18px rgb(255 255 255 / 0)",
            ],
          },
          { duration: 0.7, ease: "easeOut" }
        );
      },
      seconds(at) + index * seconds(every)
    );
  }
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

const partsOf = (picture: HTMLElement, name: string): NodeListOf<HTMLElement> =>
  picture.querySelectorAll<HTMLElement>(`[data-${name}]`);

/** Only runs when motion is allowed. */
const wake = (picture: HTMLElement): void => {
  picture.dataset["art"] = "playing";

  for (const part of partsOf(picture, "wake")) {
    wakePart(part);
  }

  for (const line of partsOf(picture, "type")) {
    type(line);
  }

  for (const line of partsOf(picture, "says")) {
    say(line);
  }
};

/** Plays a picture from the start, also when it's playing already. */
export const replayPicture = (picture: HTMLElement): void => {
  if (!prefersStill()) {
    wake(picture);
  }
};

const wakeOnView = (picture: HTMLElement): void => {
  const wakeOnce = (): void => {
    if (picture.dataset["art"] === "ready") {
      wake(picture);
    }
  };

  picture.dataset["art"] = "ready";
  inView(picture, wakeOnce, { amount: 0.5 });
  picture.addEventListener("pointerdown", ({ pointerType }) => {
    if (pointerType !== "mouse") {
      wakeOnce();
    }
  });
};

/**
 * Turns the pictures gray, and lights each one once, when half of it is in view or it is tapped.
 * They are drawn lit, so they stay lit without a script or without motion.
 */
export const wakePictures = (): void => {
  if (prefersStill()) {
    return;
  }

  for (const picture of document.querySelectorAll<HTMLElement>("[data-art]")) {
    wakeOnView(picture);
  }
};

/** An animation that never ends only runs while it can be seen. */
export const pauseOffScreen = (): void => {
  for (const element of document.querySelectorAll<HTMLElement>(
    "[data-ambient]"
  )) {
    element.style.animationPlayState = "paused";
    inView(element, () => {
      element.style.animationPlayState = "running";

      return () => {
        element.style.animationPlayState = "paused";
      };
    });
  }
};
