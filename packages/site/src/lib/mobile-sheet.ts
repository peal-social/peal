import {
  settle,
  slideSheetIn,
  slideSheetOut,
  swapLevels,
  togglePill,
} from "./menu-motion.ts";

/** The phone menu: a sheet with a first list, and one more list for each group. */
interface MobileSheet {
  /** Moves the sheet away, then runs `then`. */
  readonly close: (then: () => void) => void;
  readonly open: () => void;
  /** Goes back to the first list at once, for a sheet nobody sees. */
  readonly reset: () => void;
  readonly show: (name: string) => void;
}

const ROOT = "root";

export const createMobileSheet = (menu: HTMLElement): MobileSheet | null => {
  const find = (name: string): HTMLElement | null =>
    menu.querySelector<HTMLElement>(`[data-mobile-${name}]`);

  const sheet = find("sheet");
  const scroller = find("scroll");
  const pills = find("pills");
  const back = find("back");
  const levels = [...menu.querySelectorAll<HTMLElement>("[data-mobile-level]")];

  let shown = ROOT;

  if (sheet === null || scroller === null || pills === null || back === null) {
    return null;
  }

  const levelOf = (name: string): HTMLElement | undefined =>
    levels.find((level) => level.dataset["mobileLevel"] === name);

  return {
    close: (then) => {
      if (sheet.inert) {
        return;
      }

      sheet.inert = true;
      slideSheetOut(scroller, pills, () => {
        sheet.inert = false;
        then();
      });
    },
    open: () => {
      sheet.focus();
      slideSheetIn(scroller, pills);
    },
    reset: () => {
      shown = ROOT;
      settle(back, true);

      for (const level of levels) {
        settle(level, level !== levelOf(ROOT));
      }
    },
    show: (name) => {
      const current = levelOf(shown);
      const next = levelOf(name);

      if (name === shown || current === undefined || next === undefined) {
        return;
      }

      shown = name;
      swapLevels(scroller, current, next, name !== ROOT);
      togglePill(back, find("close"), name !== ROOT);
    },
  };
};
