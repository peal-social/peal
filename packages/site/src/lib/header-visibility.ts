/** A smaller scroll step keeps the header as it is. */
const MIN_STEP_PX = 10;

/** From here down, the bar of a dark page covers what scrolls under it. */
const SCROLLED_PX = 20;

/** Smaller screens have a header that scrolls away with the page. */
const STICKY = "(min-width: 1024px)";

/**
 * Moves the header away while the reader scrolls down, and brings it back when they scroll up.
 * It stays while the reader moves through it with the keyboard. `onHide` runs when the header leaves.
 */
export const wireHeaderVisibility = (
  header: HTMLElement,
  signal: AbortSignal,
  onHide: () => void
): void => {
  const root = document.documentElement;
  let last = globalThis.scrollY;

  const setHidden = (isHidden: boolean): void => {
    root.toggleAttribute("data-header-hidden", isHidden);
  };

  const isInUse = (): boolean =>
    header.querySelector(":focus-visible") !== null;

  const markScrolled = (): void => {
    root.toggleAttribute("data-header-scrolled", last > SCROLLED_PX);
  };

  const followDown = (step: number): void => {
    if (step > MIN_STEP_PX && !isInUse()) {
      setHidden(true);
      onHide();
    }
  };

  const onScroll = (): void => {
    const step = globalThis.scrollY - last;

    last = globalThis.scrollY;
    markScrolled();

    if (last <= 0 || step < -MIN_STEP_PX) {
      setHidden(false);
    } else {
      followDown(step);
    }
  };

  const sticky = globalThis.matchMedia(STICKY);

  /** Where the header doesn't stay on screen, a scroll costs nothing. */
  const listen = (): void => {
    globalThis.removeEventListener("scroll", onScroll);

    if (sticky.matches) {
      last = globalThis.scrollY;
      markScrolled();
      globalThis.addEventListener("scroll", onScroll, {
        passive: true,
        signal,
      });
    }
  };

  listen();
  sticky.addEventListener("change", listen, { signal });

  header.addEventListener(
    "focusin",
    () => {
      setHidden(false);
    },
    { signal }
  );
};
