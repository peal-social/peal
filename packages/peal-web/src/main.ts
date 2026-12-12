import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BrowserHost } from "effect/ui/html";
import { App } from "./App.ts";
import "./styles/tailwind.css";

const mountPoint = document.getElementById("app");
if (mountPoint !== null) {
  document.getElementById("peal-boot-style")?.remove();
  mountPoint.replaceChildren();
  Layer.launch(BrowserHost.mount(App, {}, mountPoint)).pipe(Effect.runFork);
}
