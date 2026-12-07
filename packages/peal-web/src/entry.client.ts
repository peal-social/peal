import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Component, Query, Router } from "effect/ui";
import { BrowserHost, BrowserRouter, HtmlHydrate } from "effect/ui/html";
import { Toaster } from "effect/ui/kit";
import { BrowserDomainLayer } from "#api/domain-ui.ts";
import { AppRuntimeServicesLayer, ShowToastCommand } from "#app-context.ts";
import { App } from "#App.ts";
import { AppRoute } from "#routes.ts";
import { registerTiptapElement, registerTurnstileElement } from "#ui/widgets.ts";

registerTiptapElement();

registerTurnstileElement();

const Root = Component.provide(App, Layer.provideMerge(ShowToastCommand.layer, Toaster.layer));

const container = document.querySelector("#app");
const stateScript = document.querySelector("#state");

if (container !== null) {
  const AppServices = Layer.mergeAll(
    BrowserRouter.layer({ routes: AppRoute }),
    BrowserDomainLayer,
    AppRuntimeServicesLayer,
    FetchHttpClient.layer,
  ).pipe(Layer.provideMerge(Query.layer()));

  let main;

  if (stateScript !== null && stateScript.textContent) {
    main = HtmlHydrate.hydrate(
      Root,
      Router.props(AppRoute),
      container,
      JSON.parse(stateScript.textContent),
    ).pipe(Layer.provide(AppServices));
  } else {
    container.replaceChildren();
    main = BrowserHost.mount(Root, Router.props(AppRoute), container).pipe(
      Layer.provide(AppServices),
    );
  }

  Layer.launch(main).pipe(Effect.runFork);
  document.documentElement.dataset["pealHydrated"] = "true";
}
