const EASE_PEAL = "cubic-bezier(0.22, 1, 0.36, 1)";
const REVEAL_DURATION_MS = 400;
const REVEAL_STAGGER_MS = 50;
const REVEAL_THRESHOLD = 0.1;

const REVEAL_KEYFRAMES: readonly Keyframe[] = [
  { opacity: 0.01, transform: "translateY(10px)" },
  { opacity: 1, transform: "translateY(0)" },
];

const wiredContainers = new WeakSet<Element>();

const prefersReducedMotion = (): boolean =>
  globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

const isInInitialViewport = (element: Element): boolean => {
  const rect = element.getBoundingClientRect();

  return rect.top < globalThis.innerHeight && rect.bottom > 0;
};

const animateRevealItems = (items: readonly HTMLElement[]): void => {
  for (const [index, item] of items.entries()) {
    item.animate([...REVEAL_KEYFRAMES], {
      delay: index * REVEAL_STAGGER_MS,
      duration: REVEAL_DURATION_MS,
      easing: EASE_PEAL,
      fill: "backwards",
    });
  }
};

/** Fades in a grid's cells once, the first time the grid scrolls into view. */
const wireReveal = (container: Element): void => {
  if (
    !("IntersectionObserver" in globalThis) ||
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

  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) {
        return;
      }

      observer.disconnect();

      if (prefersReducedMotion()) {
        return;
      }

      animateRevealItems(items);
    },
    { threshold: REVEAL_THRESHOLD }
  );

  observer.observe(container);
};

export const initPealReveals = (root: ParentNode = document): void => {
  for (const container of root.querySelectorAll("[data-motion-stagger]")) {
    wireReveal(container);
  }
};
