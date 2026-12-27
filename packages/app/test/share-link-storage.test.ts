import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { persistWorkspaceLocalMeta } from "../src/app/handlers/shared.ts";
import {
  makeAppPersistenceLayer,
  purgeStoredSecrets,
  readWorkspaceLocalMeta,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { makeMemoryStorage, withLiveBrowser } from "./live-browser.ts";

const reviewLink = "https://app.peal.example/review/rev_synthetic_secret";
const connectLink = "https://app.peal.example/connect/con_synthetic_secret";

const legacyMeta = JSON.stringify({
  clientConnectLink: connectLink,
  logoColor: "#415eee",
  reviewShareLink: reviewLink,
});

const appLayer = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer({ userId: "user_links", workspaceId: "ws_northstar" }),
  );

describe("share links are never kept in browser storage", () => {
  it("keeps the link in memory only when a workspace is saved", () => {
    const workspace = makeInitialWorkspaceSnapshot().workspaces[0];
    assert.isDefined(workspace);
    withLiveBrowser("/northstar/publish", (local) => {
      persistWorkspaceLocalMeta("user_links", {
        ...workspace,
        clientConnectLink: connectLink,
        reviewShareLink: reviewLink,
      });
      const stored = [...local.values()].join("\n");
      assert.isAbove(stored.length, 0);
      assert.notInclude(stored, "_synthetic_secret");
    });
  });

  it("clears links stored by older versions for every user of the browser", () => {
    const local = new Map([
      ["peal:user_a:ws_1:meta", legacyMeta],
      ["peal:user_b:ws_2:meta", legacyMeta],
      ["peal:user_c:ws_3:meta", '{"reviewShareLink":"broken'],
      ["peal:theme", "dark"],
    ]);
    const storage = makeMemoryStorage(local);
    purgeStoredSecrets(storage);

    assert.notInclude([...local.values()].join("\n"), "_synthetic_secret");
    assert.strictEqual(
      readWorkspaceLocalMeta({ userId: "user_a", workspaceId: "ws_1" }, storage)?.logoColor,
      "#415eee",
    );
    assert.isFalse(local.has("peal:user_c:ws_3:meta"));
    assert.strictEqual(local.get("peal:theme"), "dark");
  });

  it.effect("clears everything users left behind when the server says the session is over", () =>
    Effect.gen(function* () {
      const story = yield* Story.make(App, {
        route: AppRoute.Publish({ params: { workspace: "northstar" } }),
      }).pipe(Effect.provide(appLayer("/northstar/publish")));
      story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      const local = new Map([
        ["peal:user_a:ws_1:meta", legacyMeta],
        ["peal:user_b:ws_2:query", "{}"],
        ["peal:theme", "dark"],
        ["peal:default-workspace", "northstar"],
      ]);

      withLiveBrowser(
        "/northstar/publish",
        () => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: false,
              billingEnabled: true,
              email: "",
              githubEnabled: false,
              googleEnabled: false,
              name: "",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: null,
              workspaces: [],
            }),
          );
        },
        local,
      );

      story.resolve(
        AppNavigation.Login.replace({ search: { redirect: "/northstar/publish" } }),
        "navigated",
      );
      story.keepPending("persistedWorkspace");
      assert.strictEqual(story.model.authStatus, "unauthenticated");
      assert.deepStrictEqual([...local.keys()].toSorted(), [
        "peal:default-workspace",
        "peal:theme",
      ]);
    }),
  );
});
