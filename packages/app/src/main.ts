import "./styles/app.css";
import { DevTools } from "@effect/ui-devtools";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";
import { App } from "./App.ts";
import { makeAppPersistenceLayer } from "./persistence/AppPersistence.ts";
import { AppRoute } from "./routes.ts";
import { WorkspaceSnapshotQuery } from "./state/WorkspaceData.ts";
import { initPostHog } from "./telemetry/PostHogClient.ts";

const rootElement = document.getElementById("app");

if (rootElement !== null) {
  initPostHog({ apiKey: undefined });

  const devToolsLayer = import.meta.env.DEV
    ? DevTools.layer({ position: "BottomRight", server: "http://127.0.0.1:4774" })
    : Layer.empty;

  const appLayers = Layer.mergeAll(
    BrowserRouter.layer({ routes: AppRoute }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_maya", "ws_northstar"),
    devToolsLayer,
  );

  const main = BrowserHost.mount(App, Router.props(AppRoute), rootElement).pipe(
    Layer.provide(appLayers),
  );

  Effect.runFork(Layer.launch(main));
}
