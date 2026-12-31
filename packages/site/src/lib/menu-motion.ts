/** Movement for the menus in the header. Each helper leaves the page in its final state when motion is off. */

const EASE_IN_OUT = "cubic-bezier(0.42, 0, 0.58, 1)";
const PANEL_MS = 270;
const SHEET_MS = 200;
const PILL_SHIFT_MS = 450;

const REST = { transform: "translateY(0)" };
const SHRINK = [{ opacity: 1 }, { opacity: 0, transform: "scale(0.7)" }];
const LEAVE = { duration: 100, easing: "ease-in" };
const PILLS_AWAY = { opacity: 0, transform: "translateY(16px)" };

const prefersStill = (): boolean =>
  globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

const stop = (element: HTMLElement): void => {
  for (const animation of element.getAnimations()) {
    if (!(animation instanceof CSSTransition)) {
      animation.cancel();
    }
  }
};

const move = (
  element: HTMLElement,
  frames: Keyframe[],
  options: KeyframeAnimationOptions,
  then?: () => void
): void => {
  stop(element);

  if (prefersStill()) {
    then?.();

    return;
  }

  const animation = element.animate(frames, options);

  if (then !== undefined) {
    animation.addEventListener("finish", then);
  }
};

const pillsIn = (row: HTMLElement): HTMLElement[] => [
  ...row.querySelectorAll<HTMLElement>("button:not([hidden])"),
];

const contentOf = (panel: HTMLElement): HTMLElement | null =>
  panel.querySelector<HTMLElement>("[data-nav-content]");

/** Opens a desktop panel from the height of the one it replaces, or closes it. */
export const slidePanel = (
  panel: HTMLElement,
  from: number,
  isOpen: boolean
): void => {
  const content = contentOf(panel);

  delete panel.dataset["leaving"];
  panel.hidden = false;
  panel.inert = !isOpen;

  if (content !== null) {
    stop(content);
  }

  stop(panel);

  const heights = [from, isOpen ? panel.offsetHeight : 0];

  move(
    panel,
    heights.map((height) => ({ height: `${String(height)}px` })),
    {
      duration: PANEL_MS,
      easing: isOpen
        ? "cubic-bezier(0, 0, 0.2, 1)"
        : "cubic-bezier(0.4, 0, 0.6, 1)",
    },
    () => {
      panel.hidden = !isOpen;
    }
  );

  if (isOpen && content !== null) {
    move(content, [{ opacity: 0 }, { opacity: 1 }], {
      delay: 100,
      duration: 200,
      easing: "ease-out",
      fill: "backwards",
    });
  }
};

/** Fades the links of a desktop panel out, over the panel that takes its place. */
export const fadePanel = (panel: HTMLElement, from: number): void => {
  const height = `${String(from)}px`;

  stop(panel);
  panel.dataset["leaving"] = "";
  panel.inert = true;
  move(
    panel,
    [
      { height, opacity: 1 },
      { height, opacity: 0 },
    ],
    { duration: 100, easing: "ease-in" },
    () => {
      delete panel.dataset["leaving"];
      panel.hidden = true;
    }
  );
};

/** A button of the phone menu grows in and passes its size by a little. */
const popPill = (pill: HTMLElement): void => {
  move(
    pill,
    [
      { opacity: 0, transform: "scale(0.7)" },
      { offset: 0.33, transform: "scale(0.944)" },
      { offset: 0.65, transform: "scale(1.02)" },
      { opacity: 1, transform: "scale(1)" },
    ],
    { duration: 300, easing: "linear" }
  );
};

/** The sheet comes up from the bottom, and its buttons grow in where they stay. */
export const slideSheetIn = (
  sheet: HTMLElement,
  pills: HTMLElement | null
): void => {
  const options = { duration: SHEET_MS, easing: EASE_IN_OUT };

  move(sheet, [{ transform: "translateY(100%)" }, REST], options);

  if (pills !== null) {
    move(pills, [PILLS_AWAY, { opacity: 1, ...REST }], options);

    for (const pill of pillsIn(pills)) {
      popPill(pill);
    }
  }
};

/** Runs `then` once the sheet is off the screen. */
export const slideSheetOut = (
  sheet: HTMLElement,
  pills: HTMLElement | null,
  then: () => void
): void => {
  const options: KeyframeAnimationOptions = {
    duration: SHEET_MS,
    easing: EASE_IN_OUT,
    fill: "forwards",
  };

  if (pills !== null) {
    move(pills, [{ opacity: 1, ...REST }, PILLS_AWAY], options);

    for (const pill of pillsIn(pills)) {
      move(pill, SHRINK, { ...LEAVE, fill: "forwards" });
    }
  }

  move(sheet, [REST, { transform: "translateY(100%)" }], options, () => {
    then();
    stop(sheet);

    if (pills !== null) {
      stop(pills);

      for (const pill of pillsIn(pills)) {
        stop(pill);
      }
    }
  });
};

/** Stops an element that is leaving and puts it back in the page. */
export const settle = (element: HTMLElement, isHidden: boolean): void => {
  stop(element);
  element.removeAttribute("style");
  element.hidden = isHidden;
};

/** Takes an element out of the layout where it stands, plays its exit, then hides it. */
const leave = (
  element: HTMLElement,
  top: number,
  frames: Keyframe[],
  options: KeyframeAnimationOptions
): void => {
  const { offsetLeft, offsetWidth } = element;

  Object.assign(element.style, {
    left: `${String(offsetLeft)}px`,
    pointerEvents: "none",
    position: "absolute",
    top: `${String(top)}px`,
    width: `${String(offsetWidth)}px`,
  });
  move(element, frames, options, () => {
    settle(element, true);
  });
};

const at = (part: number, opacity: number): Keyframe => ({
  opacity,
  transform: `translateX(${String(part * 100)}%)`,
});

/** Slides one level of the phone menu out and the next one in. Deeper levels come from the right. */
export const swapLevels = (
  scroller: HTMLElement,
  current: HTMLElement,
  next: HTMLElement,
  isDeeper: boolean
): void => {
  const side = isDeeper ? 1 : -1;

  const options = { duration: SHEET_MS, easing: EASE_IN_OUT };

  settle(current, false);
  settle(next, true);
  leave(
    current,
    current.offsetTop - scroller.scrollTop,
    [at(0, 1), at(-side, 0)],
    options
  );
  next.hidden = false;
  scroller.scrollTo(0, 0);
  move(next, [at(side, 0), at(0, 1)], options);
};

/** Shows or hides the Back button, and moves Close to its new place. */
export const togglePill = (
  pill: HTMLElement,
  neighbour: HTMLElement | null,
  isShown: boolean
): void => {
  const isStaying = !pill.hasAttribute("hidden") && pill.style.position === "";

  if (isStaying === isShown) {
    return;
  }

  const before = neighbour?.offsetLeft ?? 0;

  if (isShown) {
    settle(pill, false);
    popPill(pill);
  } else {
    leave(pill, pill.offsetTop, SHRINK, LEAVE);
  }

  if (neighbour !== null) {
    move(
      neighbour,
      [
        {
          transform: `translateX(${String(before - neighbour.offsetLeft)}px)`,
        },
        { transform: "translateX(0)" },
      ],
      { duration: PILL_SHIFT_MS, easing: "cubic-bezier(0.4, 0, 0.2, 1)" }
    );
  }
};
