import { Effect, Layer, Schema } from "effect";
import type { Component, Renderer, View } from "effect/ui";
import type { BrowserHost } from "effect/ui/html";
import { HtmlHydrate } from "effect/ui/html";

type AnyHtmlComponent<
  Name extends string,
  Props,
  Model,
  Msg,
  Events,
  V extends View.Elements,
> = Component.Members<Name, Props, Model, Msg, Events, never, V, unknown> &
  BrowserHost.HtmlRoot<V>;

export type IslandHydrator = (
  element: HTMLElement,
  state: Renderer.State
) => void;

export type IslandLoader = () => Promise<IslandHydrator>;

export type IslandRegistry = Readonly<Record<string, IslandLoader>>;

/**
 * Wraps an `effect/ui/html` component into a typed client hydrator so
 * `bootEffectIslands` can dynamically import and hydrate heterogeneous islands
 * without pulling `HtmlServer` into browser bundles.
 */
export const makeIslandHydrator =
  <Name extends string, Props, Model, Msg, Events, V extends View.Elements>(
    component: AnyHtmlComponent<Name, Props, Model, Msg, Events, V>
  ): IslandHydrator =>
  (element, state) => {
    const props = HtmlHydrate.decodeProps(component, state);

    // SAFETY: `component` declares `R = never`, and `HtmlHydrate.hydrate`
    // satisfies `Html.Host` internally via `BrowserHost`.
    const layer = HtmlHydrate.hydrate(
      component,
      props,
      element,
      state
    ) as Layer.Layer<never, unknown>;

    Effect.runFork(Layer.launch(layer));
  };

const StateSchema = Schema.Record(Schema.String, Schema.Unknown);

const parseIslandState = (script: Element | null): Renderer.State => {
  if (script === null) {
    return {};
  }

  try {
    const parsed: unknown = JSON.parse(script.textContent || "{}");

    return Schema.is(StateSchema)(parsed) ? parsed : {};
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
 * Hydrates all `[data-peal-island]` containers on the current document using
 * dynamic `import()` per island name so unused islands never download.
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
