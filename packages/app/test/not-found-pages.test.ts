import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";
import { App } from "../src/App.ts";
import { LoadBrowserSessionCommand } from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeDemoWorkspaceSnapshot,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { liveBrowser } from "./live-browser.ts";

const layerAt = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer({ userId: "user_test", workspaceId: "ws_test" }),
  );

/** What the session check answers when nobody is signed in. */
const NOBODY = {
  billingEnabled: true,
  oauthProviders: null,
  runtimeConfig: null,
  session: null,
  sessionError: null,
  sessions: [],
  workspaces: [],
};

const routeAt = (path: string): AppRoute => Option.getOrThrow(AppRoute.parse(path));

const missingPost = HtmlLocator.role("heading", { name: "This post doesn't exist" });
const missingPage = HtmlLocator.role("heading", { name: "This page doesn't exist" });
const composerText = HtmlLocator.role("textbox", { name: "Post copy" });

describe("addresses that lead nowhere", () => {
  it.effect("shows a signed-out visitor the not-found page at an address no route has", () =>
    Effect.gen(function* () {
      const path = "/nope/abc";
      yield* liveBrowser(path);
      const scene = yield* HtmlScene.make(App, { route: routeAt(path) }).pipe(
        Effect.provide(layerAt(path)),
      );
      scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
      scene.expect(missingPage).toBeAbsent();
      // Nothing else is pending afterwards: the page doesn't send its visitor to sign in.
      scene.resolve(LoadBrowserSessionCommand.make({}), NOBODY);

      scene.expect(missingPage).toExist();
      scene.expect(HtmlLocator.role("navigation")).toBeAbsent();

      // The address leads nowhere for anyone, so signing in doesn't come back to it.
      scene.click(HtmlLocator.role("button", { name: "Go to sign in" }));
      scene.resolve(AppNavigation.Login.push({ search: {} }), "navigated");
    }),
  );

  it.effect("asks for a sign-in at every workspace address, whether or not it exists", () =>
    Effect.gen(function* () {
      for (const path of ["/northstar/publish", "/stranger/settings/billing", "/nope"]) {
        yield* liveBrowser(path);
        const story = yield* Story.make(App, { route: routeAt(path) }).pipe(
          Effect.provide(layerAt(path)),
        );
        story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
        story.resolve(LoadBrowserSessionCommand.make({}), NOBODY);
        story.resolve(AppNavigation.Login.replace({ search: { redirect: path } }), "navigated");
        assert.strictEqual(story.model.authStatus, "unauthenticated");
      }
    }),
  );

  it.effect("doesn't show someone's own workspace at the address of another one", () =>
    Effect.gen(function* () {
      const notMember = HtmlLocator.role("heading", { name: "You're not in this workspace" });

      for (const [path, isShown] of [
        ["/some-other-team/publish", true],
        ["/northstar/publish", false],
      ] as const) {
        yield* liveBrowser(path);
        const scene = yield* HtmlScene.make(App, { route: routeAt(path) }).pipe(
          Effect.provide(layerAt(path)),
        );
        scene.keepPending(LoadBrowserSessionCommand.make({}));
        scene.given((model) => ({
          ...model,
          authStatus: "authenticated" as const,
          snapshot: makeInitialWorkspaceSnapshot(),
        }));
        scene.keepPending("persistedWorkspace");

        if (isShown) {
          scene.expect(notMember).toExist();
          scene.expect(HtmlLocator.role("navigation")).toBeAbsent();
        } else {
          scene.expect(notMember).toBeAbsent();
        }
      }
    }),
  );

  it.effect("says a demo post doesn't exist instead of opening an empty composer", () =>
    Effect.gen(function* () {
      const path = "/demo/publish/post_nope";
      const scene = yield* HtmlScene.make(App, { route: routeAt(path) }).pipe(
        Effect.provide(layerAt(path)),
      );
      scene.loaded("persistedWorkspace", makeDemoWorkspaceSnapshot());

      scene.expect(missingPost).toExist();
      scene.expect(composerText).toBeAbsent();
      scene.expect(HtmlLocator.role("button", { name: "Go to Publish" })).toExist();
    }),
  );

  it.effect("waits for a live workspace's posts before it says one doesn't exist", () =>
    Effect.gen(function* () {
      const path = "/northstar/publish/post_late";
      yield* liveBrowser(path);
      const scene = yield* HtmlScene.make(App, { route: routeAt(path) }).pipe(
        Effect.provide(layerAt(path)),
      );
      const sample = makeInitialWorkspaceSnapshot();
      scene.keepPending(LoadBrowserSessionCommand.make({}));
      const withPosts = (postsSynced: boolean) => ({
        ...sample,
        workspaces: sample.workspaces.map((workspace) => ({ ...workspace, postsSynced })),
      });

      scene.given((model) => ({
        ...model,
        authStatus: "authenticated" as const,
        snapshot: withPosts(false),
      }));
      scene.keepPending("persistedWorkspace");
      scene.expect(missingPost).toBeAbsent();
      scene.expect(composerText).toBeAbsent();

      scene.given((model) => ({ ...model, snapshot: withPosts(true) }));
      scene.keepPending("persistedWorkspace");
      scene.expect(missingPost).toExist();
      scene.expect(composerText).toBeAbsent();
    }),
  );
});
