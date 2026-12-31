import type { AnimationOptions } from "motion";

import { play } from "./motion.ts";

/** How far the links of a panel travel while they fade. */
const SHIFT_PX = 10;

const LINKS_IN: AnimationOptions = {
  delay: 0.1,
  duration: 0.2,
  ease: "easeOut",
};

const OPEN: AnimationOptions = { duration: 0.25, ease: [0, 0, 0, 0.9] };
const SWITCH: AnimationOptions = { duration: 0.25, ease: "easeOut" };

const heightOf = (panel: HTMLElement | undefined): number =>
  panel?.getBoundingClientRect().height ?? 0;

const move = (x: number, y = 0): string =>
  `translate(${String(x)}px, ${String(y)}px)`;

const linksOf = (panel: HTMLElement): HTMLElement[] => [
  ...panel.querySelectorAll<HTMLElement>("[data-nav-content]"),
];

const isLeaving = (panel: HTMLElement): boolean =>
  panel.dataset["leaving"] !== undefined;

/** A move that another one interrupts never ends, so a panel that opens again is not hidden. */
const closePanel = async (panel: HTMLElement): Promise<void> => {
  panel.inert = true;
  await play(panel, { height: "0px" }, { duration: 0.3, ease: "easeInOut" });
  panel.hidden = true;
};

/** Fades the links of a panel out, over the panel that takes its place. */
const fadeLinks = async (panel: HTMLElement, x: number): Promise<void> => {
  panel.inert = true;
  panel.dataset["leaving"] = "";
  await play(
    linksOf(panel),
    { opacity: 0, transform: move(x) },
    { duration: 0.1, ease: "easeIn" }
  );

  delete panel.dataset["leaving"];
  panel.hidden = true;
};

/** Brings the links of a panel in from one side, or from above when no menu was open. */
const showLinks = (panel: HTMLElement, start: string): void => {
  const isBack = isLeaving(panel);

  void play(
    linksOf(panel),
    {
      opacity: isBack ? 1 : [0, 1],
      transform: isBack ? move(0) : [start, move(0)],
    },
    LINKS_IN
  );
};

/** Grows a panel, and the one it replaces, from the height that is on screen. */
const growPanels = async (
  next: HTMLElement,
  moving: HTMLElement[],
  from: number,
  options: AnimationOptions
): Promise<void> => {
  const [content] = linksOf(next);

  await play(
    moving,
    { height: [`${String(from)}px`, `${String(heightOf(content))}px`] },
    options
  );

  // From here the panel follows its content again, for example when the window gets narrower.
  next.style.height = "";
};

const reveal = (panel: HTMLElement): void => {
  delete panel.dataset["leaving"];
  panel.hidden = false;
  panel.inert = false;
};

/** Puts a panel in the place of another. The links slide the way the reader went. */
const swapPanels = (
  shown: HTMLElement,
  next: HTMLElement,
  isForward: boolean,
  wasOpen: boolean
): void => {
  const side = isForward ? SHIFT_PX : -SHIFT_PX;

  void fadeLinks(shown, wasOpen ? -side : -SHIFT_PX);
  showLinks(next, wasOpen ? move(side) : move(0, -SHIFT_PX));
};

const openPanel = (
  panels: HTMLElement[],
  next: HTMLElement,
  shown: HTMLElement | undefined,
  wasOpen: boolean
): void => {
  const from = heightOf(shown);
  const options = wasOpen ? SWITCH : OPEN;

  if (shown === undefined) {
    showLinks(next, move(0, -SHIFT_PX));
  } else if (shown !== next) {
    swapPanels(
      shown,
      next,
      panels.indexOf(shown) < panels.indexOf(next),
      wasOpen
    );
  }

  reveal(next);
  void growPanels(
    next,
    panels.filter((panel) => panel === next || panel === shown),
    from,
    options
  );
};

/**
 * Opens one of the header's panels, or closes them all. A panel grows from the height that is on
 * screen. `wasOpen` says that the reader came from another menu: links then slide sideways.
 */
export const showPanel = (
  panels: HTMLElement[],
  next: HTMLElement | undefined,
  wasOpen: boolean
): void => {
  const shown = panels.find(
    (panel) => !panel.hasAttribute("hidden") && !isLeaving(panel)
  );

  if (next !== undefined) {
    openPanel(panels, next, shown, wasOpen);
  } else if (shown !== undefined) {
    void closePanel(shown);
  }
};
