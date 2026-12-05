import { Effect, Layer } from "effect";
import type { Component, View } from "effect/ui";
import type { BrowserHost } from "effect/ui/html";
import { HtmlHydrate } from "effect/ui/html";

import type { IslandHydrator } from "./astro-boot";

type AnyHtmlComponent<
  Name extends string,
  Props,
  Model,
  Msg,
  Events,
  V extends View.Elements,
> = Component.Members<Name, Props, Model, Msg, Events, never, V, unknown> &
  BrowserHost.HtmlRoot<V>;

/**
 * Wraps an `effect/ui/html` component into a typed client hydrator so
 * `bootEffectIslands` can dynamically import and hydrate heterogeneous islands
 * without pulling `HtmlServer` or `effect` into the up-front layout script.
 */
export const makeIslandHydrator =
  <Name extends string, Props, Model, Msg, Events, V extends View.Elements>(
    component: AnyHtmlComponent<Name, Props, Model, Msg, Events, V>
  ): IslandHydrator =>
  (element, state) => {
    const props = HtmlHydrate.decodeProps(component, state);

    const layer = HtmlHydrate.hydrate(component, props, element, state);

    layer.pipe(Layer.launch, Effect.ignore, Effect.runFork);
  };
