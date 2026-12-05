import type { Renderer } from "effect/ui";

export type IslandHydrator = (
  element: HTMLElement,
  state: Renderer.State
) => void;

export type IslandLoader = () => Promise<IslandHydrator>;

export type IslandRegistry = Readonly<Record<string, IslandLoader>>;

const isPlainObject = (value: unknown): value is Renderer.State =>
  value !== null &&
  value !== undefined &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

const parseIslandState = (script: Element | null): Renderer.State => {
  if (script === null) {
    return {};
  }

  try {
    const parsed: unknown = JSON.parse(script.textContent || "{}");

    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const hydrateContainer = async (
  element: HTMLElement,
  loader: IslandLoader
): Promise<void> => {
  if (element.dataset["pealHydrated"] === "true") {
    return;
  }

  element.dataset["pealHydrated"] = "true";

  const stateScript =
    element.nextElementSibling?.matches("script[data-peal-island-state]") ===
    true
      ? element.nextElementSibling
      : null;

  const state = parseIslandState(stateScript);
  const hydrate = await loader();

  hydrate(element, state);
};

const scheduleIdle = (task: () => void): void => {
  if ("requestIdleCallback" in globalThis) {
    globalThis.requestIdleCallback(task, { timeout: 300 });
  } else {
    globalThis.setTimeout(task, 60);
  }
};

/**
 * Zero-dependency island bootloader: discovers `[data-peal-island]` containers
 * and dynamically imports each island chunk only when needed (`load`, `idle`,
 * or `visible`), keeping the up-front layout script well under 2 KB gzipped.
 */
export const bootEffectIslands = (registry: IslandRegistry): void => {
  const nodes = [
    ...document.querySelectorAll<HTMLElement>("[data-peal-island]"),
  ];

  for (const element of nodes) {
    const name = element.dataset["pealIsland"];
    const loader = name === undefined ? undefined : registry[name];

    if (loader === undefined) {
      continue;
    }

    const mode = element.dataset["pealHydrate"] ?? "visible";

    const run = () => {
      void hydrateContainer(element, loader);
    };

    if (mode === "load") {
      run();
    } else if (mode === "idle") {
      scheduleIdle(run);
    } else if ("IntersectionObserver" in globalThis) {
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer.disconnect();
            run();
          }
        },
        { rootMargin: "200px 0px" }
      );

      observer.observe(element);
    } else {
      run();
    }
  }
};
