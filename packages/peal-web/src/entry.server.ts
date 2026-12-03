/// <reference types="effect/ui/html/HtmlServerViteDocument" />
import { Layer } from "effect";
import { Component, Query } from "effect/ui";
import { layerHttp } from "effect/ui/html/HtmlServerHttp";
import { Toaster } from "effect/ui/kit";
import { document } from "virtual:effect/ui/document";
import { ServerDomainLayer } from "#api/domain-ui.ts";
import { AppRuntimeServicesLayer, ShowToastCommand } from "#app-context.ts";
import { App } from "#App.ts";
import { AppRoute } from "#routes.ts";

const Root = Component.provide(App, Layer.provideMerge(ShowToastCommand.layer, Toaster.layer));

const Services = Layer.mergeAll(ServerDomainLayer, AppRuntimeServicesLayer).pipe(
  Layer.provideMerge(Query.layer()),
);

export const prerender: readonly string[] = [];

export default layerHttp(Root, {
  budget: "500 millis",
  document,
  routes: AppRoute,
}).pipe(Layer.provide(Services));
