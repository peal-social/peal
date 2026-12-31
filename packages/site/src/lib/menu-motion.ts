import type { AnimationOptions } from "motion";

import { play, prefersStill } from "./motion.ts";

/** How far the links of a panel travel while they fade. */
const SHIFT_PX = 10;

const LINKS_IN: AnimationOptions = {
  delay: 0.1,
  duration: 0.2,
  ease: "easeOut",
};

const move = (x: number, y = 0): string =>
  `translate(${String(x)}px, ${String(y)}px)`;

const linksOf = (panel: HTMLElement): HTMLElement[] => [
  ...panel.querySelectorAll<HTMLElement>("[data-nav-content]"),
];

const isLeaving = (panel: HTMLElement): boolean =>
  panel.dataset["leaving"] !== undefined;

const closePanel = async (panel: HTMLElement): Promise<void> => {
  panel.inert = true;
  await play(panel, { height: 0 }, { duration: 0.3, ease: "easeInOut" });

  // The reader may have opened a menu again on the way.
  if (panel.inert && !isLeaving(panel)) {
    panel.hidden = true;
  }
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

  if (isLeaving(panel)) {
    delete panel.dataset["leaving"];
    panel.hidden = true;
  }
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

  if (next === undefined) {
    if (shown !== undefined) {
      void closePanel(shown);
    }

    return;
  }

  const from = shown?.getBoundingClientRect().height ?? 0;
  const moving = [next];

  if (shown !== next) {
    const isForward =
      shown !== undefined && panels.indexOf(shown) < panels.indexOf(next);

    const side = isForward ? SHIFT_PX : -SHIFT_PX;
    const start = wasOpen ? move(side) : move(0, -SHIFT_PX);
    const isBack = isLeaving(next);

    if (shown !== undefined) {
      moving.push(shown);
      void fadeLinks(shown, wasOpen ? -side : -SHIFT_PX);
    }

    void play(
      linksOf(next),
      {
        opacity: isBack ? 1 : [0, 1],
        transform: isBack ? move(0) : [start, move(0)],
      },
      LINKS_IN
    );
  }

  delete next.dataset["leaving"];
  next.hidden = false;
  next.inert = false;

  // On the way to "auto", the first height is read from the page.
  if (!prefersStill()) {
    for (const panel of moving) {
      panel.style.height = `${String(from)}px`;
    }
  }

  void play(
    moving,
    { height: [from, "auto"] },
    { duration: 0.25, ease: wasOpen ? "easeOut" : [0, 0, 0, 0.9] }
  );
};
