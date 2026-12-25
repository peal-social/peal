import "@fontsource-variable/geist-mono/index.css";
import "@fontsource-variable/inter/opsz.css";
import "./styles/app.css";
import { DevTools } from "@effect/ui-devtools";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";
import { bootRuntimeConfig } from "./api/PealBackendClient.ts";
import { App } from "./App.ts";
import {
  makeAppPersistenceLayer,
  purgeLegacyLastLoginMethodStorage,
  purgeStoredSecrets,
  purgeUnconsentedPostHogStorage,
  readPersistedSessionScope,
} from "./persistence/AppPersistence.ts";
import { AppRoute } from "./routes.ts";
import { WorkspaceSnapshotQuery } from "./state/WorkspaceData.ts";

const rootElement = document.getElementById("app");

if (rootElement !== null) {
  purgeUnconsentedPostHogStorage();
  purgeLegacyLastLoginMethodStorage();
  purgeStoredSecrets();

  const isDemoPath =
    window.location.pathname === "/demo" || window.location.pathname.startsWith("/demo/");

  if (!isDemoPath) {
    void bootRuntimeConfig();
  }

  const sessionScope = isDemoPath
    ? { userId: "demo", workspaceId: "ws_demo" }
    : readPersistedSessionScope();

  const devToolsLayer = import.meta.env.DEV
    ? DevTools.layer({ position: "BottomRight", server: "http://127.0.0.1:4774" })
    : Layer.empty;

  const appLayers = Layer.mergeAll(
    BrowserRouter.layer({ routes: AppRoute }),
    Layer.fresh(WorkspaceSnapshotQuery.layerLive),
    Layer.fresh(makeAppPersistenceLayer(sessionScope.userId, sessionScope.workspaceId)),
    devToolsLayer,
  );

  const main = BrowserHost.mount(App, Router.props(AppRoute), rootElement).pipe(
    Layer.provide(appLayers),
  );

  Effect.runFork(Layer.launch(main));
}
