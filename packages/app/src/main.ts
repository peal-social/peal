import "./styles/app.css";
import { DevTools } from "@effect/ui-devtools";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";
import { bootRuntimeConfig, LiveDomainUiLayer } from "./api/PealBackendClient.ts";
import { App } from "./App.ts";
import {
  makeAppPersistenceLayer,
  readPersistedSessionScope,
} from "./persistence/AppPersistence.ts";
import { AppRoute } from "./routes.ts";

const rootElement = document.getElementById("app");

if (rootElement !== null) {
  const isDemoPath =
    window.location.pathname === "/demo" || window.location.pathname.startsWith("/demo/");

  const mountApp = async () => {
    // Lock runtime split-origin API/App URLs before LiveDomainUiLayer binds `/rpc`.
    if (!isDemoPath) {
      await bootRuntimeConfig();
    }

    const sessionScope = isDemoPath
      ? { userId: "demo", workspaceId: "ws_demo" }
      : readPersistedSessionScope();

    const devToolsLayer = import.meta.env.DEV
      ? DevTools.layer({
          fields: ["commandId"],
          position: "BottomLeft",
          server: "http://127.0.0.1:4774",
        })
      : Layer.empty;

    const appLayers = Layer.mergeAll(
      BrowserRouter.layer({ routes: AppRoute }),
      makeAppPersistenceLayer(sessionScope.userId, sessionScope.workspaceId),
      LiveDomainUiLayer,
      devToolsLayer,
    );

    const main = BrowserHost.mount(App, Router.props(AppRoute), rootElement).pipe(
      Layer.provide(appLayers),
    );

    Effect.runFork(Layer.launch(main));
  };

  void mountApp();
}
