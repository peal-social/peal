/// <reference types="effect/ui/html/HtmlServerViteDocument" />
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Component, Query } from "effect/ui";
import { layerHttp } from "effect/ui/html/HtmlServerHttp";
import { Toaster } from "effect/ui/kit";
import { document } from "virtual:effect/ui/document";
import { AllDomainUILayers, commandHeadersFor, ServerClientsLayer } from "#api/domain-ui.ts";
import { AppRuntimeServicesLayer, ShowToastCommand } from "#app-context.ts";
import { App } from "#App.ts";
import { AuthService } from "#auth/service.ts";
import { ReadRouterHashCommand } from "#browser/router-commands.ts";
import { BrowserStorage } from "#browser/storage.ts";
import { AppRoute, responseStatusFor } from "#routes.ts";

// Per-request local Query.Cache, Toaster, and root Domain EffectUI layers (including
// each Api's `Held` receipts Ref) so concurrent SSR renders never share cached
// session, query, or read-your-writes state across users or workspaces.
const Root = Component.provide(
  App,
  Layer.fresh(
    Layer.mergeAll(
      Query.layer(),
      AllDomainUILayers.pipe(Layer.provide(commandHeadersFor(null))),
      ReadRouterHashCommand.layer,
      Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
    ),
  ),
  { local: true },
);

const SsrInfra = Layer.mergeAll(
  AuthService.ssrLayer,
  BrowserStorage.ssrLayer,
  FetchHttpClient.layer,
);

const Services = Layer.mergeAll(
  ServerClientsLayer,
  AppRuntimeServicesLayer.pipe(Layer.provideMerge(SsrInfra)),
);

export const prerender: readonly string[] = [];

export default layerHttp(Root, {
  budget: "500 millis",
  document,
  routes: AppRoute,
  status: (route) => responseStatusFor(route),
}).pipe(Layer.provide(Services));
