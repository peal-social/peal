import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";
import { App } from "./App.ts";
import { AppRoute } from "./routes.ts";
import "./styles/tailwind.css";

const mountPoint = document.getElementById("app");
if (mountPoint !== null) {
  document.getElementById("peal-boot-style")?.remove();
  mountPoint.replaceChildren();

  const Main = Layer.unwrap(
    Effect.gen(function* () {
      const route = yield* Router.currentRoute(AppRoute);
      return BrowserHost.mount(App, { route }, mountPoint);
    }),
  ).pipe(Layer.provide(BrowserRouter.layer({ routes: AppRoute })));

  Layer.launch(Main).pipe(Effect.runFork);
}
