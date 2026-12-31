import type { AnimationOptions } from "motion";
import { hover, press } from "motion";

import { play } from "./motion.ts";

/** The phone menu: a sheet with a first list, and one more list for each group. */
interface MobileSheet {
  /** Moves the sheet away, then runs `then`, unless the sheet was opened again on the way. */
  readonly close: (then: () => void) => Promise<void>;
  /** Brings the sheet up on its first list. */
  readonly open: () => void;
  readonly show: (name: string) => void;
}

const ROOT = "root";
const SLIDE: AnimationOptions = { duration: 0.2, ease: "easeInOut" };
const PILL_OUT: AnimationOptions = { duration: 0.1, ease: "easeIn" };
const PILL_SHIFT: AnimationOptions = { duration: 0.45, ease: [0.4, 0, 0.1, 1] };
const CENTER = "translateX(0%)";

/** What was still on screen carries on from where it is. */
const enter = <Value>(
  isNew: boolean,
  from: Value,
  to: Value
): Value | Value[] => (isNew ? [from, to] : to);

/** A pill moves and grows at the same time, so it needs `x` and `scale` apart from each other. */
const growPill = (pill: HTMLElement, isNew: boolean): void => {
  void play(pill, { opacity: enter(isNew, 0, 1), scale: enter(isNew, 0.7, 1) });
};

/** Takes a list out of the layout where it stands, for the time it needs to leave. */
const pin = (level: HTMLElement, scroller: HTMLElement): void => {
  Object.assign(level.style, {
    left: `${String(level.offsetLeft)}px`,
    position: "absolute",
    top: `${String(level.offsetTop - scroller.scrollTop)}px`,
    width: `${String(level.offsetWidth)}px`,
  });
  level.inert = true;
};

const unpin = (level: HTMLElement, isHidden: boolean): void => {
  Object.assign(level.style, { left: "", position: "", top: "", width: "" });
  level.inert = false;
  level.hidden = isHidden;
};

const dim = (item: Element): (() => void) => {
  const options = item.matches("button") ? { duration: 0.1 } : {};

  void play(item, { opacity: 0.5 }, options);

  return () => {
    void play(item, { opacity: 1 }, options);
  };
};

const shrink = (pill: Element): (() => void) => {
  void play(pill, { scale: 0.95 });

  return () => {
    void play(pill, { scale: 1 });
  };
};

/** Answers a finger or a pointer on the lists and on the pills. */
const wirePresses = (
  menu: HTMLElement,
  pills: HTMLElement[],
  signal: AbortSignal
): void => {
  const items = menu.querySelectorAll("[data-mobile-level] :is(a, button)");

  const stops = [press(items, dim), hover(items, dim), press(pills, shrink)];

  signal.addEventListener("abort", () => {
    for (const stop of stops) {
      stop();
    }
  });
};

export const createMobileSheet = (
  menu: HTMLElement,
  signal: AbortSignal
): MobileSheet | null => {
  const find = (name: string): HTMLElement | null =>
    menu.querySelector<HTMLElement>(`[data-mobile-${name}]`);

  const sheet = find("sheet");
  const scroller = find("scroll");
  const pills = find("pills");
  const back = find("back");
  const close = find("close");
  const levels = [...menu.querySelectorAll<HTMLElement>("[data-mobile-level]")];

  let shown = ROOT;

  if (
    sheet === null ||
    scroller === null ||
    pills === null ||
    back === null ||
    close === null
  ) {
    return null;
  }

  wirePresses(menu, [back, close], signal);

  const levelOf = (name: string): HTMLElement | undefined =>
    levels.find((level) => level.dataset["mobileLevel"] === name);

  const reset = (): void => {
    shown = ROOT;
    back.hidden = true;

    for (const level of levels) {
      unpin(level, level !== levelOf(ROOT));
    }

    void play(levels, { opacity: 1, transform: CENTER }, { duration: 0 });
    void play(close, { x: 0 }, { duration: 0 });
  };

  /** Close stays in place until Back is gone. */
  const hideBack = async (): Promise<void> => {
    back.inert = true;
    await play(back, { opacity: 0, scale: 0.7 }, PILL_OUT);

    if (back.inert) {
      back.hidden = true;
    }
  };

  /** Back grows in, and Close glides to its new place. */
  const showBack = (): void => {
    const isNew = back.hasAttribute("hidden");
    const before = close.offsetLeft;

    back.hidden = false;
    back.inert = false;
    growPill(back, isNew);

    if (isNew) {
      void play(close, { x: [before - close.offsetLeft, 0] }, PILL_SHIFT);
    }
  };

  const leave = async (level: HTMLElement, x: string): Promise<void> => {
    pin(level, scroller);
    await play(level, { opacity: 0, transform: x }, SLIDE);

    if (level.inert) {
      unpin(level, true);
    }
  };

  /** Deeper lists come from the right, and bring the Back button. */
  const swap = (
    current: HTMLElement,
    next: HTMLElement,
    isDeeper: boolean
  ): void => {
    const [from, to] = isDeeper
      ? ["translateX(100%)", "translateX(-100%)"]
      : ["translateX(-100%)", "translateX(100%)"];

    const isNew = !next.inert;

    void leave(current, to);
    unpin(next, false);
    scroller.scrollTo(0, 0);
    void play(
      next,
      { opacity: enter(isNew, 0, 1), transform: enter(isNew, from, CENTER) },
      SLIDE
    );

    if (isDeeper) {
      showBack();
    } else {
      void hideBack();
    }
  };

  return {
    close: async (then) => {
      if (sheet.inert) {
        return;
      }

      sheet.inert = true;
      void play(pills, { opacity: 0, transform: "translateY(16px)" }, SLIDE);
      void play(close, { opacity: 0, scale: 0.7 }, PILL_OUT);
      await play(scroller, { transform: "translateY(100%)" }, SLIDE);

      if (sheet.inert) {
        sheet.inert = false;
        then();
      }
    },
    open: () => {
      const isNew = !sheet.inert;

      sheet.inert = false;
      reset();
      sheet.focus();
      void play(
        scroller,
        { transform: enter(isNew, "translateY(100%)", "translateY(0%)") },
        SLIDE
      );
      void play(
        pills,
        {
          opacity: enter(isNew, 0, 1),
          transform: enter(isNew, "translateY(16px)", "translateY(0px)"),
        },
        SLIDE
      );
      growPill(close, isNew);
    },
    show: (name) => {
      const current = levelOf(shown);
      const next = levelOf(name);

      if (name !== shown && current !== undefined && next !== undefined) {
        shown = name;
        swap(current, next, name !== ROOT);
      }
    },
  };
};
