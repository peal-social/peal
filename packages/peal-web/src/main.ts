import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";
import { makeAuthCommandsLayer } from "#auth/commands";
import { makeConnectCommandsLayer } from "#sync/connect";
import { BrowserWorkspaceDomainsLayer } from "#sync/workspace-layers";
import { App } from "./App.ts";
import { AppRoute } from "./routes.ts";
import "./styles/tailwind.css";

const mountPoint = document.getElementById("app");
if (mountPoint !== null) {
  document.getElementById("peal-boot-style")?.remove();
  mountPoint.replaceChildren();

  const Main = BrowserHost.mount(App, Router.props(AppRoute), mountPoint).pipe(
    Layer.provide([
      BrowserRouter.layer({ routes: AppRoute }),
      makeAuthCommandsLayer(),
      makeConnectCommandsLayer(),
      BrowserWorkspaceDomainsLayer,
    ]),
  );

  Layer.launch(Main).pipe(Effect.runFork);
}
