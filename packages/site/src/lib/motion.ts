import { animate, inView, stagger } from "motion";

const EASE_PEAL = [0.22, 1, 0.36, 1] as const;

const wiredContainers = new WeakSet<Element>();

const prefersReducedMotion = (): boolean =>
  globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

const isInInitialViewport = (element: Element): boolean => {
  const rect = element.getBoundingClientRect();

  return rect.top < globalThis.innerHeight && rect.bottom > 0;
};

/** Fades in a grid's cells once, the first time the grid scrolls into view. */
const wireReveal = (container: Element): void => {
  if (
    wiredContainers.has(container) ||
    prefersReducedMotion() ||
    isInInitialViewport(container)
  ) {
    return;
  }

  const items = [
    ...container.querySelectorAll<HTMLElement>("[data-motion-item]"),
  ];

  if (items.length === 0) {
    return;
  }

  wiredContainers.add(container);

  const stop = inView(
    container,
    () => {
      stop();

      if (prefersReducedMotion()) {
        return;
      }

      animate(
        items,
        { opacity: [0.01, 1], y: [10, 0] },
        { delay: stagger(0.05), duration: 0.4, ease: EASE_PEAL }
      );
    },
    { amount: 0.1 }
  );
};

export const initPealReveals = (root: ParentNode = document): void => {
  for (const container of root.querySelectorAll("[data-motion-stagger]")) {
    wireReveal(container);
  }
};
