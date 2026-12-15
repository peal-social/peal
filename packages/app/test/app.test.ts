import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { App } from "../src/App.ts";
import {
  clearUserPersistence,
  makeAppPersistenceLayer,
  persistencePrefixFor,
} from "../src/persistence/AppPersistence.ts";
import { pealDomainUi } from "../src/persistence/DomainClients.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_test", "ws_northstar"),
  );

describe("Peal V2 Core App (Phase 6)", () => {
  it.effect("renders the 7-item AppShell and sample week onboarding on Calendar", () =>
    Effect.gen(function* () {
      const rendered = yield* HtmlServer.renderToHtml(App, {
        route: AppRoute.Calendar(),
      }).pipe(Effect.provide(makeTestAppLayer("/calendar")));

      assert.include(rendered.html, "Calendar");
      assert.include(rendered.html, "Compose");
      assert.include(rendered.html, "Posts");
      assert.include(rendered.html, "Media");
      assert.include(rendered.html, "Ads");
      assert.include(rendered.html, "Analytics");
      assert.include(rendered.html, "Settings");
      assert.include(rendered.html, "Connect a social channel");
      assert.include(rendered.html, "Connect Claude / Cursor MCP");
      assert.include(rendered.html, "Q4 Vision Latency Benchmarks");
    }),
  );

  it.effect("enforces X API $0.20 link guardrail and 1-click move-to-self-reply in Composer", () =>
    Effect.gen(function* () {
      const composerScene = yield* HtmlScene.make(App, {
        route: AppRoute.Compose(),
      }).pipe(Effect.provide(makeTestAppLayer("/compose")));

      composerScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

      const copyField = HtmlLocator.role("textbox", { name: "Post copy" });
      composerScene.type(copyField, "Read the benchmark at https://peal.social/docs");

      composerScene.expect(Locator.text("X API link-post surcharge guardrail ($0.20)")).toExist();
      composerScene
        .expect(HtmlLocator.role("button", { name: "Schedule post" }))
        .toHaveAttribute("aria-disabled", "true");

      composerScene.click(HtmlLocator.role("button", { name: "Move link to self-reply" }));

      composerScene
        .expect(HtmlLocator.role("textbox", { name: "Thread follow-up part (2/2)" }))
        .toHaveValue("Link: https://peal.social/docs");
    }),
  );

  it.effect("preserves failed post drafts and retries cleanly on Posts view", () =>
    Effect.gen(function* () {
      const postsScene = yield* HtmlScene.make(App, {
        route: AppRoute.Posts(),
      }).pipe(Effect.provide(makeTestAppLayer("/posts")));

      postsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      postsScene.expect(Locator.text("Draft preserved — nothing lost")).toExist();
      postsScene.click(HtmlLocator.role("button", { name: "Retry publish" }));
      postsScene.expect(Locator.text("Draft preserved — nothing lost")).toBeAbsent();
    }),
  );

  it("scopes and clears user+workspace localStorage persistence keys cleanly", () => {
    const store = new Map<string, string>([
      [`${persistencePrefixFor("user_a", "ws_1")}snap`, "1"],
      [`${persistencePrefixFor("user_a", "ws_2")}snap`, "2"],
      [`${persistencePrefixFor("user_b", "ws_1")}snap`, "3"],
      ["unrelated_key", "keep"],
    ]);

    const fakeStorage: Storage = {
      clear: () => store.clear(),
      getItem: (key) => store.get(key) ?? null,
      key: (index) => [...store.keys()][index] ?? null,
      get length() {
        return store.size;
      },
      removeItem: (key) => {
        store.delete(key);
      },
      setItem: (key, value) => {
        store.set(key, value);
      },
    };

    const removed = clearUserPersistence("user_a", fakeStorage);

    assert.equal(removed, 2);
    assert.isFalse(store.has(`${persistencePrefixFor("user_a", "ws_1")}snap`));
    assert.isTrue(store.has(`${persistencePrefixFor("user_b", "ws_1")}snap`));
    assert.isTrue(store.has("unrelated_key"));
    assert.isDefined(pealDomainUi.CreatePost);
    assert.isDefined(pealDomainUi.ProposeAdChange);
  });
});
