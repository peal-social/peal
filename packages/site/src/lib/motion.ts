import { animate, inView, stagger } from "motion";

const initializedScenes = new WeakSet<Element>();
const initializedStaggers = new WeakSet<Element>();

const EASE_PEAL = [0.22, 1, 0.36, 1] as const;

const TRANSITION_REVEAL = {
  duration: 0.38,
  ease: EASE_PEAL,
} as const;

const TRANSITION_HOVER = {
  duration: 0.18,
  ease: EASE_PEAL,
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
        const startOffset = Math.min(index * 4, 8);

        void animate(
          layer,
          { opacity: [0.45, 1], y: [startOffset, 0] },
          {
            ...TRANSITION_REVEAL,
            delay: index * 0.05,
          }
        );
      }

      if (drawPaths.length > 0) {
        void animate(
          drawPaths,
          { pathLength: [0, 1] },
          {
            delay: stagger(0.05, { startDelay: 0.06 }),
            duration: 0.5,
            ease: EASE_PEAL,
          }
        );
      }

      if (discs.length > 0) {
        void animate(
          discs,
          { opacity: [0.45, 1], y: [6, 0] },
          {
            ...TRANSITION_REVEAL,
            delay: stagger(0.05, { startDelay: 0.12 }),
          }
        );
      }

      for (const [index, pulse] of pulses.entries()) {
        const delay = Math.min(parsePulseDelay(pulse, index), 0.3);

        void animate(
          pulse,
          { opacity: [0.35, 0.85], pathOffset: [-0.5, 0] },
          {
            delay,
            duration: 0.5,
            ease: EASE_PEAL,
          }
        );
      }
    },
    { amount: 0.2 }
  );

  const hoverTarget = scene.closest("[data-iso-hover-target]") ?? scene;

  const applyHoverState = (hovered: boolean): void => {
    for (const [index, layer] of layers.entries()) {
      const requested = parseLiftOffset(layer, -(index * 2));
      const clamped = Math.max(-4, Math.min(4, requested));
      const liftY = hovered ? clamped : 0;

      void animate(layer, { y: liftY }, TRANSITION_HOVER);
    }

    for (const [index, disc] of discs.entries()) {
      const requested = parseLiftOffset(disc, -(2 + index));
      const clamped = Math.max(-4, Math.min(4, requested));
      const liftY = hovered ? clamped : 0;

      void animate(
        disc,
        {
          opacity: 1,
          y: liftY,
        },
        TRANSITION_HOVER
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
        { opacity: [0.01, 1], y: [8, 0] },
        {
          delay: stagger(0.05),
          duration: 0.38,
          ease: EASE_PEAL,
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
    TRANSITION_REVEAL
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
