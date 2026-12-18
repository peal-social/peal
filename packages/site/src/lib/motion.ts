import { animate, inView, stagger } from "motion";

const initializedScenes = new WeakSet<Element>();
const initializedStaggers = new WeakSet<Element>();

const SPRING_REVEAL = {
  damping: 24,
  stiffness: 240,
  type: "spring",
} as const;

const SPRING_HOVER = {
  damping: 22,
  stiffness: 260,
  type: "spring",
} as const;

const SPRING_DISC = {
  damping: 20,
  stiffness: 280,
  type: "spring",
} as const;

export const prefersReducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const parseLiftOffset = (
  element: HTMLElement | SVGElement,
  fallback: number
): number => {
  const { isoLift } = element.dataset;

  if (isoLift === undefined || isoLift.trim() === "") {
    return fallback;
  }

  const parsed = Number(isoLift);

  return Number.isFinite(parsed) ? parsed : fallback;
};

const parsePulseDelay = (
  element: HTMLElement | SVGElement,
  index: number
): number => {
  const { isoPulseDelay } = element.dataset;

  if (isoPulseDelay === undefined || isoPulseDelay.trim() === "") {
    return index * 0.65;
  }

  const parsed = Number(isoPulseDelay);

  return Number.isFinite(parsed) ? parsed : index * 0.65;
};

const wireIsometricScene = (scene: Element): void => {
  if (initializedScenes.has(scene)) {
    return;
  }

  initializedScenes.add(scene);

  if (prefersReducedMotion()) {
    return;
  }

  const layers = [
    ...scene.querySelectorAll<HTMLElement | SVGElement>("[data-iso-layer]"),
  ];

  const drawPaths = [
    ...scene.querySelectorAll<SVGGeometryElement>("[data-iso-draw]"),
  ];

  const discs = [
    ...scene.querySelectorAll<HTMLElement | SVGElement>("[data-iso-disc]"),
  ];

  const pulses = [
    ...scene.querySelectorAll<SVGGeometryElement>("[data-iso-pulse]"),
  ];

  let revealed = false;

  const stopReveal = inView(
    scene,
    () => {
      if (revealed) {
        return;
      }

      revealed = true;
      stopReveal();

      for (const [index, layer] of layers.entries()) {
        const startOffset = index * 5;

        void animate(
          layer,
          { opacity: [0.45, 1], y: [startOffset, 0] },
          {
            ...SPRING_REVEAL,
            delay: index * 0.06,
          }
        );
      }

      if (drawPaths.length > 0) {
        void animate(
          drawPaths,
          { pathLength: [0, 1] },
          {
            delay: stagger(0.075, { startDelay: 0.08 }),
            duration: 0.8,
            ease: [0.22, 1, 0.36, 1],
          }
        );
      }

      if (discs.length > 0) {
        void animate(
          discs,
          { opacity: [0.4, 1], scale: [0.92, 1], y: [6, 0] },
          {
            ...SPRING_DISC,
            delay: stagger(0.08, { startDelay: 0.16 }),
          }
        );
      }
    },
    { amount: 0.2 }
  );

  for (const [index, pulse] of pulses.entries()) {
    const delay = parsePulseDelay(pulse, index);

    void animate(
      pulse,
      { opacity: [0.25, 0.95, 0.25], pathOffset: [-1, 0] },
      {
        delay,
        duration: 2.8,
        ease: "easeInOut",
        repeat: Number.POSITIVE_INFINITY,
      }
    );
  }

  const hoverTarget = scene.closest("[data-iso-hover-target]") ?? scene;

  const applyHoverState = (hovered: boolean): void => {
    for (const [index, layer] of layers.entries()) {
      const liftY = hovered ? parseLiftOffset(layer, -(index * 4.5)) : 0;

      void animate(layer, { y: liftY }, hovered ? SPRING_HOVER : SPRING_REVEAL);
    }

    for (const [index, disc] of discs.entries()) {
      const liftY = hovered ? parseLiftOffset(disc, -(12 + index * 3)) : 0;

      void animate(
        disc,
        {
          opacity: 1,
          scale: hovered ? 1.07 : 1,
          y: liftY,
        },
        hovered ? SPRING_DISC : SPRING_REVEAL
      );
    }
  };

  hoverTarget.addEventListener("pointerenter", () => {
    applyHoverState(true);
  });

  hoverTarget.addEventListener("pointerleave", () => {
    applyHoverState(false);
  });
};

const wireMotionStagger = (container: Element): void => {
  if (initializedStaggers.has(container)) {
    return;
  }

  initializedStaggers.add(container);

  if (prefersReducedMotion()) {
    return;
  }

  const items = [
    ...container.querySelectorAll<HTMLElement>("[data-motion-item]"),
  ];

  if (items.length === 0) {
    return;
  }

  let revealed = false;

  const stopReveal = inView(
    container,
    () => {
      if (revealed) {
        return;
      }

      revealed = true;
      stopReveal();

      void animate(
        items,
        { opacity: [0.01, 1], y: [12, 0] },
        {
          delay: stagger(0.055),
          duration: 0.48,
          ease: [0.22, 1, 0.36, 1],
        }
      );
    },
    { amount: 0.1 }
  );
};

export const animateSpringLift = (
  element: Element,
  options: { readonly opacity: number; readonly y: number }
): void => {
  if (prefersReducedMotion()) {
    return;
  }

  void animate(
    element,
    { opacity: options.opacity, y: options.y },
    SPRING_REVEAL
  );
};

export const initPealIsometricMotion = (root: ParentNode = document): void => {
  const scenes = root.querySelectorAll("[data-iso-scene]");

  for (const scene of scenes) {
    wireIsometricScene(scene);
  }

  const staggers = root.querySelectorAll("[data-motion-stagger]");

  for (const container of staggers) {
    wireMotionStagger(container);
  }
};
