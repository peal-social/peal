import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

/** One element on the way from a focused control up to its page or dialog, with its neighbours. */
interface FocusStep {
  readonly following: readonly Element[];
  readonly node: Element;
  readonly parent: Element;
  readonly preceding: readonly Element[];
}

interface FocusEntry {
  readonly control: HTMLElement;
  readonly steps: readonly FocusStep[];
}

const HISTORY_LENGTH = 6;
const POPUP_SELECTOR = "dialog, [role='dialog'], [role='alertdialog'], [role='menu']";
const ROW_SELECTOR = "article, li, tr";
const CONTROL_SELECTOR = "a[href], button, input, select, textarea";

/**
 * Keeps keyboard focus on the page when the control that had it leaves the document, for example
 * after "Clear filters", "Remove" or "Revoke". Browsers then drop focus to the body, so the next Tab
 * starts from the top of the page.
 *
 * Focus moves to the next row, else the previous one, else the nearest part of the page that is left
 * (its row, search field or heading). Rows take focus themselves, not their first button, so a second
 * Enter never acts on another row. A blank click is left alone. Returns the cleanup.
 */
const installFocusKeeper = (page: Document): (() => void) => {
  let history: readonly FocusEntry[] = [];
  let frame = 0;

  const isShown = (element: Element): boolean =>
    element.isConnected && element.checkVisibility({ visibilityProperty: true });

  const take = (element: Element): boolean => {
    if (!(element instanceof HTMLElement) || !isShown(element)) {
      return false;
    }
    if (!element.matches(CONTROL_SELECTOR) && !element.hasAttribute("tabindex")) {
      element.setAttribute("tabindex", "-1");
      element.addEventListener("blur", () => element.removeAttribute("tabindex"), { once: true });
    }
    element.focus();
    return page.activeElement === element;
  };

  // A touch screen would open its keyboard over the results, so it gets the heading instead.
  const takeRegion = (region: Element): boolean => {
    if (region.textContent.trim() === "") {
      return false;
    }
    const search = globalThis.matchMedia("(pointer: coarse)").matches
      ? null
      : region.querySelector("input[type='search']");
    const heading = region.querySelector("h1, h2, h3");
    return (
      (search !== null && take(search)) ||
      (heading !== null && take(heading)) ||
      (region.matches(ROW_SELECTOR) && take(region))
    );
  };

  const takeNear = (steps: readonly FocusStep[]): boolean => {
    const step = steps.find(({ parent }) => parent.isConnected);
    if (step === undefined) {
      return false;
    }
    const rows = step.node.matches(CONTROL_SELECTOR)
      ? []
      : [...step.following, ...step.preceding].filter(
          (row) => row.tagName === step.node.tagName && row.className === step.node.className,
        );
    return (
      rows.some((row) => (row.matches("section") ? takeRegion(row) : take(row))) ||
      steps.slice(steps.indexOf(step)).some(({ parent }) => takeRegion(parent))
    );
  };

  const restore = (): void => {
    const [last] = history;
    if (last === undefined || (page.activeElement ?? page.body) !== page.body) {
      return;
    }
    // Still there: a closing dialog, a disabled button, or the router moving to a new page.
    if (isShown(last.control)) {
      return;
    }
    if (history.some(({ control, steps }) => take(control) || takeNear(steps))) {
      return;
    }
    const main = page.querySelector("main");
    if (main !== null) {
      takeRegion(main);
    }
  };

  const remember = (control: EventTarget | null): void => {
    if (!(control instanceof HTMLElement) || control === page.body) {
      return;
    }
    const steps: FocusStep[] = [];
    const boundary = control.closest(`main, ${POPUP_SELECTOR}`);
    let node: Element = control;
    while (boundary !== null && node !== boundary && node.parentElement !== null) {
      const parent = node.parentElement;
      const siblings = [...parent.children];
      const position = siblings.indexOf(node);
      steps.push({
        following: siblings.slice(position + 1),
        node,
        parent,
        preceding: siblings.slice(0, position).toReversed(),
      });
      node = parent;
    }
    history = [{ control, steps }, ...history.filter((entry) => entry.control !== control)].slice(
      0,
      HISTORY_LENGTH,
    );
  };

  const onFocusIn = (event: FocusEvent): void => {
    remember(event.target);
  };

  const onPointerDown = (): void => {
    history = [];
  };

  const observer = new MutationObserver(() => {
    if (Array.isReadonlyArrayNonEmpty(history) && page.activeElement === page.body) {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(restore);
    }
  });

  // A post opened from its link has focus before this starts.
  remember(page.activeElement);
  page.addEventListener("focusin", onFocusIn);
  page.addEventListener("pointerdown", onPointerDown, true);
  observer.observe(page.body, { childList: true, subtree: true });

  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    page.removeEventListener("focusin", onFocusIn);
    page.removeEventListener("pointerdown", onPointerDown, true);
  };
};

/** Subscription stream that runs the focus keeper for as long as the app is mounted. */
export const keepFocusOnPage: Stream.Stream<never> = Stream.unwrap(
  Effect.acquireRelease(
    Effect.sync(() => installFocusKeeper(globalThis.document)),
    (uninstall) => Effect.sync(uninstall),
  ).pipe(Effect.as(Stream.never)),
);

/** Scrolls the settings sidebar to the open page's link, which a short window leaves below the fold. */
export const revealActiveSettingsLink: Stream.Stream<never> = Stream.fromEffectDrain(
  Effect.sync(() => {
    requestAnimationFrame(() => {
      globalThis.document
        .querySelector("nav[aria-label='Settings navigation'] [aria-current='page']")
        ?.scrollIntoView({ block: "nearest" });
    });
  }),
);
