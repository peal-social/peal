import type { AnimationOptions } from "motion";
import { hover, press, spring } from "motion";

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

/** What a fade does when nothing else is said. */
const FADE: AnimationOptions = { duration: 0.3, ease: [0.25, 0.1, 0.35, 1] };

const BOUNCE: AnimationOptions = { damping: 30, stiffness: 550, type: spring };
const PILL_OUT: AnimationOptions = { duration: 0.1, ease: "easeIn" };
const PILL_SHIFT: AnimationOptions = { duration: 0.45, ease: [0.4, 0, 0.1, 1] };
const CENTER = "translateX(0%)";
const SMALL = "scale(0.7)";
const FULL = "scale(1)";

/** What was still on screen carries on from where it is. */
const enter = <Value>(
  isNew: boolean,
  from: Value,
  to: Value
): Value | Value[] => (isNew ? [from, to] : to);

const growPill = (pill: HTMLElement, isNew: boolean): void => {
  void play(pill, { opacity: enter(isNew, 0, 1) }, FADE);
  void play(pill, { transform: enter(isNew, SMALL, FULL) }, BOUNCE);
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
  const options = item.matches("button") ? { ...FADE, duration: 0.1 } : FADE;

  void play(item, { opacity: 0.5 }, options);

  return () => {
    void play(item, { opacity: 1 }, options);
  };
};

const shrink = (pill: Element): (() => void) => {
  void play(pill, { transform: "scale(0.95)" }, BOUNCE);

  return () => {
    void play(pill, { transform: FULL }, BOUNCE);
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

/**
 * A quick second tap would land on a link of the list that slides in. Every tap that starts while
 * `isSliding` is ignored. Clicks from the keyboard have a detail of 0, and still count.
 */
const ignoreEarlyTaps = (
  scroller: HTMLElement,
  isSliding: () => boolean,
  signal: AbortSignal
): void => {
  let isEarly = false;

  scroller.addEventListener(
    "pointerdown",
    () => {
      isEarly = isSliding();
    },
    { capture: true, signal }
  );
  scroller.addEventListener(
    "click",
    (event) => {
      if (isEarly && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    { capture: true, signal }
  );
};

/** Puts an element back as the page was written, wherever its move was. */
const settle = (element: HTMLElement): void => {
  for (const animation of element.getAnimations()) {
    animation.cancel();
  }

  element.removeAttribute("style");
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
  let isSliding = false;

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
  ignoreEarlyTaps(scroller, () => isSliding, signal);

  const levelOf = (name: string): HTMLElement | undefined =>
    levels.find((level) => level.dataset["mobileLevel"] === name);

  const reset = (): void => {
    shown = ROOT;
    isSliding = false;
    settle(back);
    back.hidden = true;
    void play(close, { translate: "0px" }, { duration: 0 });

    for (const level of levels) {
      settle(level);
      unpin(level, level !== levelOf(ROOT));
    }
  };

  /** Close stays in place until Back is gone. If Back returns first, this never gets to the end. */
  const hideBack = async (): Promise<void> => {
    back.inert = true;
    await play(back, { opacity: 0, transform: SMALL }, PILL_OUT);
    back.hidden = true;
  };

  /** Back grows in, and Close glides to its new place. */
  const showBack = (): void => {
    const isNew = back.hasAttribute("hidden");
    const before = close.offsetLeft;

    back.hidden = false;
    back.inert = false;
    growPill(back, isNew);

    if (isNew) {
      // `translate` is apart from `transform`, so Close can shift and grow at the same time.
      void play(
        close,
        { translate: [`${String(before - close.offsetLeft)}px`, "0px"] },
        PILL_SHIFT
      );
    }
  };

  const leave = async (level: HTMLElement, x: string): Promise<void> => {
    pin(level, scroller);
    await play(level, { opacity: 0, transform: x }, SLIDE);
    unpin(level, true);
  };

  const arrive = async (
    level: HTMLElement,
    from: string,
    isNew: boolean
  ): Promise<void> => {
    isSliding = true;
    await play(
      level,
      { opacity: enter(isNew, 0, 1), transform: enter(isNew, from, CENTER) },
      SLIDE
    );
    isSliding = false;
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
    void arrive(next, from, isNew);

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
      void play(close, { opacity: 0, transform: SMALL }, PILL_OUT);
      await play(scroller, { transform: "translateY(100%)" }, SLIDE);
      sheet.inert = false;
      then();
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
