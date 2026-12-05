import { Effect, Schema } from "effect";
import type { Component, View } from "effect/ui";
import type { BrowserHost } from "effect/ui/html";
import { Html, HtmlServer } from "effect/ui/html";

export type IslandHydrateMode = "idle" | "load" | "visible";

export interface RenderedEffectIsland {
  readonly html: string;
  readonly island: string;
  readonly mode: IslandHydrateMode;
  readonly stateJson: string;
}

type AnyHtmlComponent<
  Name extends string,
  Props,
  Model,
  Msg,
  Events,
  V extends View.Elements,
> = Component.Members<Name, Props, Model, Msg, Events, never, V, unknown> & BrowserHost.HtmlRoot<V>;

/**
 * Server-renders a static `effect/ui/html` view to an escaped HTML string.
 * Ships 0 KB of client JavaScript to Astro pages.
 */
export const renderEffectView = async (
  render: (h: Html.H<never>) => View.Content<never>,
): Promise<string> => {
  const Static = Html.component({
    message: Schema.Never,
    model: Schema.Struct({}),
    name: "PealStaticView",
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => render(h),
  });

  // SAFETY: Static has no service requirements (`R = never`), so renderToHtml
  // produces an Effect requiring no context beyond the built-in noopHost.
  const rendered = await Effect.runPromise(
    HtmlServer.renderToHtml(Static, {}, { static: true }) as Effect.Effect<
      HtmlServer.Rendered<Record<string, never>>
    >,
  );

  return rendered.html;
};

/**
 * Server-renders an interactive `effect/ui/html` island with its serialized
 * props and initial state for zero-mismatch hydration via `bootEffectIslands`.
 */
export const renderEffectIsland = async <
  Name extends string,
  Props,
  Model,
  Msg,
  Events,
  V extends View.Elements,
>(
  island: string,
  component: AnyHtmlComponent<Name, Props, Model, Msg, Events, V>,
  props: Component.PropsInput<Props>,
  mode: IslandHydrateMode = "visible",
): Promise<RenderedEffectIsland> => {
  const rendered = await Effect.runPromise(
    HtmlServer.renderToHtml(component, props, {
      includeProps: true,
      static: true,
    }),
  );

  return {
    html: rendered.html,
    island,
    mode,
    stateJson: HtmlServer.serializeState(rendered.state),
  };
};
