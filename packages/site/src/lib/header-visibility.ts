/** A smaller scroll step keeps the header as it is. */
const MIN_STEP_PX = 10;

/**
 * Moves the header away while the reader scrolls down, and brings it back when they scroll up.
 * It stays while the reader moves through it with the keyboard. The styles only use this on wide
 * screens. `onHide` runs when the header leaves.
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

  globalThis.addEventListener(
    "scroll",
    () => {
      const step = globalThis.scrollY - last;

      last = globalThis.scrollY;

      if (last <= 0 || step < -MIN_STEP_PX) {
        setHidden(false);
      } else if (step > MIN_STEP_PX && !isInUse()) {
        setHidden(true);
        onHide();
      }
    },
    { passive: true, signal }
  );

  header.addEventListener(
    "focusin",
    () => {
      setHidden(false);
    },
    { signal }
  );
};
