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

const firstOf = (locator: Locator.Locator): Locator.Locator =>
  Locator.make(`first(${locator.description})`, (root) => Locator.all(root, locator).slice(0, 1));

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
      assert.include(rendered.html, "Add connection");
      assert.include(rendered.html, "Connect MCP");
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

      composerScene.expect(Locator.text("X link surcharge ($0.20)")).toExist();
      composerScene
        .expect(HtmlLocator.role("button", { name: "Schedule" }))
        .toHaveAttribute("aria-disabled", "true");

      composerScene.click(HtmlLocator.role("button", { name: "Move link to self-reply" }));

      composerScene
        .expect(HtmlLocator.role("textbox", { name: "Self-reply (2/2)" }))
        .toHaveValue("Link: https://peal.social/docs");
    }),
  );

  it.effect("preserves failed post drafts and retries cleanly on Posts view", () =>
    Effect.gen(function* () {
      const postsScene = yield* HtmlScene.make(App, {
        route: AppRoute.Posts(),
      }).pipe(Effect.provide(makeTestAppLayer("/posts")));

      postsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      postsScene.expect(Locator.text("Draft saved")).toExist();
      postsScene.click(HtmlLocator.role("button", { name: "Retry" }));
      postsScene.expect(Locator.text("Draft saved")).toBeAbsent();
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

describe("Peal V2 Ads, Agency Reviews, Analytics & Settings (Phase 7)", () => {
  it.effect(
    "approves a Meta Change Sheet proposal to Live verified and supports 1-click Rollback",
    () =>
      Effect.gen(function* () {
        const adsScene = yield* HtmlScene.make(App, {
          route: AppRoute.Ads(),
        }).pipe(Effect.provide(makeTestAppLayer("/ads")));

        adsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        adsScene.expect(Locator.text("Attribution: 1d_view_7d_click")).toExist();
        adsScene.click(HtmlLocator.role("tab", { name: /Change Sheets/u }));
        adsScene.expect(Locator.text("Account is read-only")).toExist();

        const approveButtons = HtmlLocator.role("button", { name: "Approve" });
        adsScene.click(firstOf(approveButtons));
        adsScene.expect(Locator.text("Live verified")).toExist();

        adsScene.click(HtmlLocator.role("button", { name: "Rollback" }));
        adsScene.expect(Locator.text("Rolled back")).toExist();
      }),
  );

  it.effect(
    "renders standalone zero-login /review/:token without AppShell and records client sign-off",
    () =>
      Effect.gen(function* () {
        const rendered = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Review({ params: { token: "wk_dec15_northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/review/wk_dec15_northstar")));

        assert.include(rendered.html, "Review");
        assert.notInclude(rendered.html, "Connect MCP");

        const reviewScene = yield* HtmlScene.make(App, {
          route: AppRoute.Review({ params: { token: "wk_dec15_northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/review/wk_dec15_northstar")));

        reviewScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        reviewScene
          .expect(firstOf(HtmlLocator.role("button", { name: "Approve" })))
          .toHaveAttribute("aria-disabled", "true");

        reviewScene.type(HtmlLocator.role("textbox", { name: "Your name" }), "Dana Sterling");
        reviewScene.click(firstOf(HtmlLocator.role("button", { name: "Approve" })));
        reviewScene.expect(Locator.text("Recorded by Dana Sterling: Approved")).toExist();
      }),
  );

  it.effect("renders Day-1 organic analytics with Peal + Native badges and CSV export", () =>
    Effect.gen(function* () {
      const analyticsScene = yield* HtmlScene.make(App, {
        route: AppRoute.Analytics(),
      }).pipe(Effect.provide(makeTestAppLayer("/analytics")));

      analyticsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      analyticsScene.expect(Locator.text("Peal")).toExist();
      analyticsScene.expect(Locator.text("Native")).toExist();
      analyticsScene.expect(Locator.text("Organic impressions")).toExist();
      analyticsScene
        .expect(HtmlLocator.role("button", { name: "14d" }))
        .toHaveAttribute("aria-pressed", "true");

      analyticsScene.click(HtmlLocator.role("button", { name: "7d" }));
      analyticsScene
        .expect(HtmlLocator.role("button", { name: "7d" }))
        .toHaveAttribute("aria-pressed", "true");

      analyticsScene.click(HtmlLocator.role("button", { name: "Export CSV" }));
      analyticsScene
        .expect(
          Locator.text(
            "post_id,title,platform,origin,published_date,impressions,likes,comments,shares,clicks",
          ),
        )
        .toExist();
    }),
  );

  it.effect(
    "supports 1-click self-serve cancellation, card removal, and workspace erasure in Settings",
    () =>
      Effect.gen(function* () {
        const settingsScene = yield* HtmlScene.make(App, {
          route: AppRoute.Settings(),
        }).pipe(Effect.provide(makeTestAppLayer("/settings")));

        settingsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        // Workspace erasure
        settingsScene.click(HtmlLocator.role("button", { name: "Delete workspace" }));
        settingsScene.expect(Locator.text("Workspace erasure initiated")).toExist();

        // Connections tab
        settingsScene.click(HtmlLocator.role("tab", { name: /Connections/u }));
        settingsScene.expect(Locator.text("Client connect link")).toExist();

        // Billing 1-click cancel & card removal
        settingsScene.click(HtmlLocator.role("tab", { name: "Billing" }));
        settingsScene.click(HtmlLocator.role("button", { name: "Remove card" }));
        settingsScene.expect(Locator.text("No payment method on file")).toExist();

        settingsScene.click(HtmlLocator.role("button", { name: "Cancel plan" }));
        settingsScene.expect(Locator.text("Cancelled (period end)")).toExist();
      }),
  );

  it.effect(
    "supports Cmd+K command menu, live Composer preview switching, and interactive chart scrubbing",
    () =>
      Effect.gen(function* () {
        const calScene = yield* HtmlScene.make(App, {
          route: AppRoute.Calendar(),
        }).pipe(Effect.provide(makeTestAppLayer("/calendar")));

        calScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        calScene.fireDocument("keydown", { key: "k", meta: true }).expectDefaultPrevented();
        calScene.expect(HtmlLocator.role("dialog", { name: "Command menu" })).toExist();

        calScene.type(
          HtmlLocator.role("searchbox", { name: "Search commands and posts" }),
          "Manage Connections",
        );
        calScene.expect(Locator.text("Manage Connections")).toExist();

        calScene.fireDocument("keydown", { editable: true, key: "Escape" });
        calScene.expect(HtmlLocator.role("dialog", { name: "Command menu" })).toBeAbsent();

        const composeScene = yield* HtmlScene.make(App, {
          route: AppRoute.Compose(),
        }).pipe(Effect.provide(makeTestAppLayer("/compose")));

        composeScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        composeScene.expect(Locator.text("Live preview")).toExist();
        composeScene.type(
          HtmlLocator.role("textbox", { name: "X override" }),
          "Short X hook without links",
        );
        composeScene.click(HtmlLocator.role("button", { name: "Preview X" }));
        composeScene.expect(Locator.text("Short X hook without links")).toExist();

        const analyticsScene = yield* HtmlScene.make(App, {
          route: AppRoute.Analytics(),
        }).pipe(Effect.provide(makeTestAppLayer("/analytics")));

        analyticsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        analyticsScene.click(HtmlLocator.role("button", { name: /^Dec 14:/u }));
        analyticsScene.expect(Locator.text("Peal: 14.6k")).toExist();

        // Dark mode toggle + OS prefers-color-scheme reactivity
        analyticsScene.click(HtmlLocator.role("button", { name: "Switch to dark mode" }));
        analyticsScene
          .expect(HtmlLocator.role("button", { name: "Switch to light mode" }))
          .toExist();
        analyticsScene.click(HtmlLocator.role("button", { name: "Switch to light mode" }));
        analyticsScene
          .expect(HtmlLocator.role("button", { name: "Switch to dark mode" }))
          .toExist();
      }),
  );
});
