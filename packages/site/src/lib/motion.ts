import { animate, inView, stagger } from "motion";

const EASE_PEAL = [0.22, 1, 0.36, 1] as const;

const TRANSITION_REVEAL = {
  duration: 0.4,
  ease: EASE_PEAL,
} as const;

const TRANSITION_HOVER = {
  duration: 0.22,
  ease: EASE_PEAL,
} as const;

const PULSE_DURATION_SECONDS = 2.8;
const MAX_HOVER_LIFT_PX = 16;

interface PlaybackControl {
  pause: () => void;
  play: () => void;
  stop: () => void;
}

interface SceneHandle {
  cleanup: () => void;
  isConnected: () => boolean;
  onReducedMotionChange: (reduced: boolean) => void;
  syncPulsePlayback: () => void;
}

const sceneCleanups = new WeakMap<Element, () => void>();
const staggerCleanups = new WeakMap<Element, () => void>();
const wordRevealCleanups = new WeakMap<Element, () => void>();

const activeScenes = new Set<SceneHandle>();
const activeStaggers = new Set<() => void>();
const activeWordReveals = new Set<() => void>();

let globalController: AbortController | undefined;

const getReducedMotionQuery = (): MediaQueryList =>
  globalThis.matchMedia("(prefers-reduced-motion: reduce)");

const prefersReducedMotion = (): boolean => getReducedMotionQuery().matches;

const isInInitialViewport = (element: Element): boolean => {
  const rect = element.getBoundingClientRect();

  return rect.top < globalThis.innerHeight && rect.bottom > 0;
};

const isLcpProtected = (element: Element): boolean =>
  element.closest("[data-motion-lcp]") !== null || isInInitialViewport(element);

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

const stopControlSet = (controls: Set<PlaybackControl>): void => {
  for (const control of controls) {
    control.stop();
  }

  controls.clear();
};

const stopControlMap = (controls: Map<Element, PlaybackControl>): void => {
  for (const control of controls.values()) {
    control.stop();
  }

  controls.clear();
};

const replaceElementControl = (
  controls: Map<Element, PlaybackControl>,
  element: Element,
  nextControl: PlaybackControl
): void => {
  const previous = controls.get(element);

  if (previous !== undefined) {
    previous.stop();
  }

  controls.set(element, nextControl);
};

const resetElementPresentation = (
  elements: readonly (HTMLElement | SVGElement)[]
): void => {
  for (const element of elements) {
    element.style.removeProperty("opacity");
    element.style.removeProperty("transform");
  }
};

const syncAllPulsePlayback = (): void => {
  for (const scene of activeScenes) {
    if (!scene.isConnected()) {
      scene.cleanup();
      continue;
    }

    scene.syncPulsePlayback();
  }
};

const handleReducedMotionChange = (event: MediaQueryListEvent): void => {
  for (const scene of activeScenes) {
    if (!scene.isConnected()) {
      scene.cleanup();
      continue;
    }

    scene.onReducedMotionChange(event.matches);
  }
};

const maybeTeardownGlobalListeners = (): void => {
  if (
    activeScenes.size === 0 &&
    activeStaggers.size === 0 &&
    activeWordReveals.size === 0 &&
    globalController !== undefined
  ) {
    globalController.abort();
    globalController = undefined;
  }
};

const ensureGlobalListeners = (): void => {
  if (globalController !== undefined) {
    return;
  }

  const controller = new AbortController();
  const { signal } = controller;

  globalController = controller;

  document.addEventListener("visibilitychange", syncAllPulsePlayback, {
    signal,
  });

  getReducedMotionQuery().addEventListener(
    "change",
    handleReducedMotionChange,
    { signal }
  );

  globalThis.addEventListener(
    "pagehide",
    () => {
      destroyPealIsometricMotion();
    },
    { signal }
  );

  document.addEventListener(
    "astro:before-swap",
    () => {
      destroyPealIsometricMotion();
    },
    { signal }
  );
};

const wireIsometricScene = (scene: Element): (() => void) | undefined => {
  if (sceneCleanups.has(scene)) {
    return undefined;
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

  const hoverTarget = scene.closest("[data-iso-hover-target]") ?? scene;
  const controller = new AbortController();
  const { signal } = controller;

  const revealControls = new Set<PlaybackControl>();
  const hoverControls = new Map<Element, PlaybackControl>();
  const pulseControls = new Set<PlaybackControl>();

  let cleanedUp = false;
  let revealed = false;
  let sceneVisible = false;
  let pulsesStarted = false;
  let stopReveal: (() => void) | undefined;
  let stopPulseView: (() => void) | undefined;

  const startOrResumePulses = (): void => {
    if (
      cleanedUp ||
      pulses.length === 0 ||
      prefersReducedMotion() ||
      document.hidden ||
      !sceneVisible
    ) {
      return;
    }

    if (pulsesStarted) {
      for (const control of pulseControls) {
        control.play();
      }

      return;
    }

    pulsesStarted = true;

    for (const [index, pulse] of pulses.entries()) {
      const delay = parsePulseDelay(pulse, index);

      const control = animate(
        pulse,
        { pathOffset: [0, 1] },
        {
          delay,
          duration: PULSE_DURATION_SECONDS,
          ease: "linear",
          repeat: Number.POSITIVE_INFINITY,
        }
      );

      pulseControls.add(control);
    }
  };

  const pausePulses = (): void => {
    for (const control of pulseControls) {
      control.pause();
    }
  };

  const stopPulses = (): void => {
    stopControlSet(pulseControls);
    pulsesStarted = false;

    for (const pulse of pulses) {
      pulse.setAttribute("stroke-dashoffset", "0");
      pulse.style.removeProperty("stroke-dashoffset");
      pulse.style.removeProperty("opacity");
    }
  };

  const runReveal = (): void => {
    if (revealed || cleanedUp || prefersReducedMotion()) {
      return;
    }

    revealed = true;

    if (stopReveal !== undefined) {
      stopReveal();
      stopReveal = undefined;
    }

    const aboveFold = isLcpProtected(scene);

    for (const [index, layer] of layers.entries()) {
      const startOffset = Math.min(index * 4, 8);

      const control = animate(
        layer,
        aboveFold
          ? { y: [startOffset, 0] }
          : { opacity: [0.55, 1], y: [startOffset, 0] },
        {
          ...TRANSITION_REVEAL,
          delay: index * 0.05,
        }
      );

      revealControls.add(control);
    }

    if (drawPaths.length > 0 && !aboveFold) {
      const control = animate(
        drawPaths,
        { pathLength: [0, 1] },
        {
          delay: stagger(0.05, { startDelay: 0.06 }),
          duration: 0.5,
          ease: EASE_PEAL,
        }
      );

      revealControls.add(control);
    }

    if (discs.length > 0) {
      const control = animate(
        discs,
        aboveFold ? { y: [6, 0] } : { opacity: [0.55, 1], y: [8, 0] },
        {
          ...TRANSITION_REVEAL,
          delay: stagger(0.05, { startDelay: 0.12 }),
        }
      );

      revealControls.add(control);
    }
  };

  const applyHoverState = (hovered: boolean): void => {
    if (cleanedUp || prefersReducedMotion()) {
      return;
    }

    for (const [index, layer] of layers.entries()) {
      const requested = parseLiftOffset(layer, -(index * 2));

      const clamped = Math.max(
        -MAX_HOVER_LIFT_PX,
        Math.min(MAX_HOVER_LIFT_PX, requested)
      );

      const control = animate(
        layer,
        { y: hovered ? clamped : 0 },
        TRANSITION_HOVER
      );

      replaceElementControl(hoverControls, layer, control);
    }

    for (const [index, disc] of discs.entries()) {
      const requested = parseLiftOffset(disc, -(2 + index));

      const clamped = Math.max(
        -MAX_HOVER_LIFT_PX,
        Math.min(MAX_HOVER_LIFT_PX, requested)
      );

      const control = animate(
        disc,
        { opacity: 1, y: hovered ? clamped : 0 },
        TRANSITION_HOVER
      );

      replaceElementControl(hoverControls, disc, control);
    }
  };

  const handle: SceneHandle = {
    cleanup: () => {
      if (cleanedUp) {
        return;
      }

      cleanedUp = true;
      controller.abort();

      if (stopReveal !== undefined) {
        stopReveal();
        stopReveal = undefined;
      }

      if (stopPulseView !== undefined) {
        stopPulseView();
        stopPulseView = undefined;
      }

      stopControlSet(revealControls);
      stopControlMap(hoverControls);
      stopPulses();

      activeScenes.delete(handle);
      sceneCleanups.delete(scene);
      maybeTeardownGlobalListeners();
    },
    isConnected: () => scene.isConnected,
    onReducedMotionChange: (reduced: boolean) => {
      if (reduced) {
        stopControlSet(revealControls);
        stopControlMap(hoverControls);
        stopPulses();
        resetElementPresentation(layers);
        resetElementPresentation(discs);
        resetElementPresentation(drawPaths);

        return;
      }

      if (sceneVisible) {
        startOrResumePulses();
      }
    },
    syncPulsePlayback: () => {
      if (document.hidden || prefersReducedMotion() || !sceneVisible) {
        pausePulses();

        return;
      }

      startOrResumePulses();
    },
  };

  if (!prefersReducedMotion()) {
    stopReveal = inView(
      scene,
      () => {
        runReveal();
      },
      { amount: 0.2 }
    );
  }

  if (pulses.length > 0) {
    stopPulseView = inView(
      scene,
      () => {
        sceneVisible = true;
        startOrResumePulses();

        return () => {
          sceneVisible = false;
          pausePulses();
        };
      },
      { amount: 0.05 }
    );
  }

  hoverTarget.addEventListener(
    "pointerenter",
    () => {
      applyHoverState(true);
    },
    { signal }
  );

  hoverTarget.addEventListener(
    "pointerleave",
    () => {
      applyHoverState(false);
    },
    { signal }
  );

  hoverTarget.addEventListener(
    "focusin",
    () => {
      applyHoverState(true);
    },
    { signal }
  );

  hoverTarget.addEventListener(
    "focusout",
    (event) => {
      if (
        event instanceof FocusEvent &&
        event.relatedTarget instanceof Node &&
        hoverTarget.contains(event.relatedTarget)
      ) {
        return;
      }

      applyHoverState(false);
    },
    { signal }
  );

  sceneCleanups.set(scene, handle.cleanup);
  activeScenes.add(handle);
  ensureGlobalListeners();

  return handle.cleanup;
};

const wireMotionStagger = (container: Element): (() => void) | undefined => {
  if (staggerCleanups.has(container) || prefersReducedMotion()) {
    return undefined;
  }

  const items = [
    ...container.querySelectorAll<HTMLElement>("[data-motion-item]"),
  ];

  if (items.length === 0 || isLcpProtected(container)) {
    return undefined;
  }

  const controls = new Set<PlaybackControl>();
  let cleanedUp = false;
  let revealed = false;
  let stopReveal: (() => void) | undefined;

  const cleanup = (): void => {
    if (cleanedUp) {
      return;
    }

    cleanedUp = true;

    if (stopReveal !== undefined) {
      stopReveal();
      stopReveal = undefined;
    }

    stopControlSet(controls);
    activeStaggers.delete(cleanup);
    staggerCleanups.delete(container);
    maybeTeardownGlobalListeners();
  };

  stopReveal = inView(
    container,
    () => {
      if (revealed || cleanedUp || prefersReducedMotion()) {
        return;
      }

      revealed = true;

      if (stopReveal !== undefined) {
        stopReveal();
        stopReveal = undefined;
      }

      const control = animate(
        items,
        { opacity: [0.01, 1], y: [10, 0] },
        {
          delay: stagger(0.05),
          duration: TRANSITION_REVEAL.duration,
          ease: EASE_PEAL,
        }
      );

      controls.add(control);
    },
    { amount: 0.1 }
  );

  staggerCleanups.set(container, cleanup);
  activeStaggers.add(cleanup);
  ensureGlobalListeners();

  return cleanup;
};

const wireWordReveal = (container: Element): (() => void) | undefined => {
  if (wordRevealCleanups.has(container) || prefersReducedMotion()) {
    return undefined;
  }

  const words = [
    ...container.querySelectorAll<HTMLElement>("[data-motion-word]"),
  ];

  if (words.length === 0 || isLcpProtected(container)) {
    return undefined;
  }

  const controls = new Set<PlaybackControl>();
  let cleanedUp = false;
  let revealed = false;
  let stopReveal: (() => void) | undefined;

  const cleanup = (): void => {
    if (cleanedUp) {
      return;
    }

    cleanedUp = true;

    if (stopReveal !== undefined) {
      stopReveal();
      stopReveal = undefined;
    }

    stopControlSet(controls);
    activeWordReveals.delete(cleanup);
    wordRevealCleanups.delete(container);
    maybeTeardownGlobalListeners();
  };

  stopReveal = inView(
    container,
    () => {
      if (revealed || cleanedUp || prefersReducedMotion()) {
        return;
      }

      revealed = true;

      if (stopReveal !== undefined) {
        stopReveal();
        stopReveal = undefined;
      }

      const control = animate(
        words,
        { opacity: [0.25, 1], y: [10, 0] },
        {
          delay: stagger(0.025),
          duration: TRANSITION_REVEAL.duration,
          ease: EASE_PEAL,
        }
      );

      controls.add(control);
    },
    { amount: 0.25 }
  );

  wordRevealCleanups.set(container, cleanup);
  activeWordReveals.add(cleanup);
  ensureGlobalListeners();

  return cleanup;
};

const destroyPealIsometricMotion = (): void => {
  for (const scene of activeScenes) {
    scene.cleanup();
  }

  for (const cleanup of activeStaggers) {
    cleanup();
  }

  for (const cleanup of activeWordReveals) {
    cleanup();
  }

  if (globalController !== undefined) {
    globalController.abort();
    globalController = undefined;
  }
};

export const initPealIsometricMotion = (
  root: ParentNode = document
): (() => void) => {
  const registeredCleanups: (() => void)[] = [];

  for (const scene of root.querySelectorAll("[data-iso-scene]")) {
    const cleanup = wireIsometricScene(scene);

    if (cleanup !== undefined) {
      registeredCleanups.push(cleanup);
    }
  }

  for (const container of root.querySelectorAll("[data-motion-stagger]")) {
    const cleanup = wireMotionStagger(container);

    if (cleanup !== undefined) {
      registeredCleanups.push(cleanup);
    }
  }

  for (const container of root.querySelectorAll("[data-motion-words]")) {
    const cleanup = wireWordReveal(container);

    if (cleanup !== undefined) {
      registeredCleanups.push(cleanup);
    }
  }

  return () => {
    for (const cleanup of registeredCleanups) {
      cleanup();
    }
  };
};
