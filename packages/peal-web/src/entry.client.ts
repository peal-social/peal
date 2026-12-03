import { Effect, Layer } from "effect";
import { Component, Query, Router } from "effect/ui";
import { BrowserHost, BrowserRouter, HtmlHydrate } from "effect/ui/html";
import { Toaster } from "effect/ui/kit";
import { BrowserDomainLayer } from "#api/domain-ui.ts";
import { AppRuntimeServicesLayer } from "#app-context.ts";
import { App } from "#App.ts";
import { AppRoute } from "#routes.ts";
import { registerTiptapElement, registerTurnstileElement } from "#ui/widgets.ts";

registerTiptapElement();

registerTurnstileElement();

const Root = Component.provide(App, Toaster.layer);

const container = document.querySelector("#app");
const stateScript = document.querySelector("#__effect_ui_state__");

if (container !== null) {
  const AppServices = Layer.mergeAll(
    BrowserRouter.layer({ routes: AppRoute }),
    BrowserDomainLayer,
    AppRuntimeServicesLayer,
  ).pipe(Layer.provideMerge(Query.layer()));

  const main =
    stateScript !== null && stateScript.textContent
      ? HtmlHydrate.hydrate(
          Root,
          Router.props(AppRoute),
          container,
          JSON.parse(stateScript.textContent),
        ).pipe(Layer.provide(AppServices))
      : BrowserHost.mount(Root, Router.props(AppRoute), container).pipe(Layer.provide(AppServices));

  Layer.launch(main).pipe(Effect.runFork);
}
