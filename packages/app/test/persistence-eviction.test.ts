import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Query, Router } from "effect/ui";
import { Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import type { PersistedSessionScope } from "../src/persistence/AppPersistence.ts";
import {
  ANALYTICS_CONSENT_STORAGE_KEY,
  clearAllUserPersistence,
  clearUserPersistence,
  clearWorkspacePersistence,
  DEFAULT_WORKSPACE_STORAGE_KEY,
  makeAppPersistenceLayer,
  ONBOARDING_STORAGE_KEY,
  persistencePrefixFor,
  THEME_STORAGE_KEY,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { makeMemoryStorage, withLiveBrowser } from "./live-browser.ts";

const queryKeyFor = (scope: PersistedSessionScope, argsWorkspaceId = scope.workspaceId): string =>
  JSON.stringify([
    persistencePrefixFor(scope.userId, scope.workspaceId),
    "peal/WorkspaceSnapshotQuery",
    JSON.stringify({ workspaceId: argsWorkspaceId }),
  ]);

const makeSessionQueryLayer = (scope: PersistedSessionScope, storage: Storage) =>
  Layer.merge(WorkspaceSnapshotQuery.layerSample, Query.layer()).pipe(
    Layer.provide(makeAppPersistenceLayer(scope, storage)),
  );

describe("localStorage workspace cache eviction and unauthenticated persistence guard", () => {
  it.effect(
    "evicts real QueryPersistence JSON-array keys on clearWorkspacePersistence without touching other workspaces, users, or global preferences",
    () =>
      Effect.gen(function* () {
        const local = new Map<string, string>([
          [THEME_STORAGE_KEY, "dark"],
          [ONBOARDING_STORAGE_KEY, "creator"],
          [DEFAULT_WORKSPACE_STORAGE_KEY, "northstar"],
          [
            ANALYTICS_CONSENT_STORAGE_KEY,
            JSON.stringify({
              choice: "declined",
              decidedAtMs: 1_775_000_000_000,
              noticeVersion: 1,
              userId: "u1",
            }),
          ],
          ["peal:u1:ws1:meta", JSON.stringify({ logoColor: "#415eee" })],
          ["peal:u1:ws10:meta", JSON.stringify({ logoColor: "#111111" })],
          [
            queryKeyFor({ userId: "u1", workspaceId: "ws10" }),
            '{"version":"2.3.0","timestamp":1,"savedAt":1,"value":{}}',
          ],
          [
            queryKeyFor({ userId: "u1", workspaceId: "ws2" }),
            '{"version":"2.3.0","timestamp":1,"savedAt":1,"value":{}}',
          ],
          [
            queryKeyFor({ userId: "u2", workspaceId: "ws1" }),
            '{"version":"2.3.0","timestamp":1,"savedAt":1,"value":{}}',
          ],
          ['["other","key"]', "keep"],
          ["[broken-json", "keep"],
        ]);
        const storage = makeMemoryStorage(local);

        // Run a real QueryPersistence.layerKvs write and close its scope so it flushes to storage.
        yield* WorkspaceSnapshotQuery.get({ workspaceId: "ws1" }).pipe(
          Effect.provide(makeSessionQueryLayer({ userId: "u1", workspaceId: "ws1" }, storage)),
        );

        const persistedKey = queryKeyFor({ userId: "u1", workspaceId: "ws1" });
        assert.isTrue(
          local.has(persistedKey),
          "QueryPersistence.layerKvs should write JSON-array key for authenticated user+workspace",
        );

        const removedCount = clearWorkspacePersistence(
          { userId: "u1", workspaceId: "ws1" },
          storage,
        );
        assert.equal(removedCount, 2);
        assert.isFalse(local.has(persistedKey));
        assert.isFalse(local.has("peal:u1:ws1:meta"));

        // Preserves sibling workspace (including prefix-similar ws10), other user, global prefs, and foreign keys.
        assert.isTrue(local.has("peal:u1:ws10:meta"));
        assert.isTrue(local.has(queryKeyFor({ userId: "u1", workspaceId: "ws10" })));
        assert.isTrue(local.has(queryKeyFor({ userId: "u1", workspaceId: "ws2" })));
        assert.isTrue(local.has(queryKeyFor({ userId: "u2", workspaceId: "ws1" })));
        assert.strictEqual(local.get(THEME_STORAGE_KEY), "dark");
        assert.strictEqual(local.get(ONBOARDING_STORAGE_KEY), "creator");
        assert.strictEqual(local.get(DEFAULT_WORKSPACE_STORAGE_KEY), "northstar");
        assert.isTrue(local.has(ANALYTICS_CONSENT_STORAGE_KEY));
        assert.strictEqual(local.get('["other","key"]'), "keep");
        assert.strictEqual(local.get("[broken-json"), "keep");
      }),
  );

  it("evicts all JSON-array and raw keys for a user on clearUserPersistence without touching other users or global preferences", () => {
    const local = new Map<string, string>([
      [THEME_STORAGE_KEY, "light"],
      [ANALYTICS_CONSENT_STORAGE_KEY, '{"choice":"granted"}'],
      ["peal:u1:ws1:meta", '{"logoColor":"#415eee"}'],
      [queryKeyFor({ userId: "u1", workspaceId: "ws1" }), '{"value":{}}'],
      [queryKeyFor({ userId: "u1", workspaceId: "ws2" }), '{"value":{}}'],
      ["peal:u10:ws1:meta", '{"logoColor":"#222222"}'],
      [queryKeyFor({ userId: "u10", workspaceId: "ws1" }), '{"value":{}}'],
      [queryKeyFor({ userId: "u2", workspaceId: "ws1" }), '{"value":{}}'],
    ]);
    const storage = makeMemoryStorage(local);

    const removedCount = clearUserPersistence("u1", storage);
    assert.equal(removedCount, 3);
    assert.isFalse(local.has("peal:u1:ws1:meta"));
    assert.isFalse(local.has(queryKeyFor({ userId: "u1", workspaceId: "ws1" })));
    assert.isFalse(local.has(queryKeyFor({ userId: "u1", workspaceId: "ws2" })));

    assert.isTrue(local.has("peal:u10:ws1:meta"));
    assert.isTrue(local.has(queryKeyFor({ userId: "u10", workspaceId: "ws1" })));
    assert.isTrue(local.has(queryKeyFor({ userId: "u2", workspaceId: "ws1" })));
    assert.strictEqual(local.get(THEME_STORAGE_KEY), "light");
    assert.isTrue(local.has(ANALYTICS_CONSENT_STORAGE_KEY));
  });

  it("evicts every user's JSON-array and raw keys (including legacy anonymous:pending) on clearAllUserPersistence", () => {
    const local = new Map<string, string>([
      [THEME_STORAGE_KEY, "dark"],
      [ONBOARDING_STORAGE_KEY, "agency"],
      [DEFAULT_WORKSPACE_STORAGE_KEY, "acme"],
      [ANALYTICS_CONSENT_STORAGE_KEY, '{"choice":"declined"}'],
      ["peal:u1:ws1:meta", '{"logoColor":"#415eee"}'],
      [queryKeyFor({ userId: "u1", workspaceId: "ws1" }), '{"value":{}}'],
      [queryKeyFor({ userId: "u2", workspaceId: "ws9" }), '{"value":{}}'],
      [queryKeyFor({ userId: "anonymous", workspaceId: "pending" }, ""), '{"value":{}}'],
      ['["other","key"]', "keep"],
    ]);
    const storage = makeMemoryStorage(local);

    clearAllUserPersistence(storage);

    assert.deepStrictEqual([...local.keys()].toSorted(), [
      '["other","key"]',
      ANALYTICS_CONSENT_STORAGE_KEY,
      DEFAULT_WORKSPACE_STORAGE_KEY,
      ONBOARDING_STORAGE_KEY,
      THEME_STORAGE_KEY,
    ]);
  });

  it.effect("does not persist anonymous:pending or incomplete session scopes to localStorage", () =>
    Effect.gen(function* () {
      const local = new Map<string, string>();
      const storage = makeMemoryStorage(local);

      yield* WorkspaceSnapshotQuery.get({ workspaceId: "" }).pipe(
        Effect.provide(
          makeSessionQueryLayer({ userId: "anonymous", workspaceId: "pending" }, storage),
        ),
      );
      yield* WorkspaceSnapshotQuery.get({ workspaceId: "" }).pipe(
        Effect.provide(makeSessionQueryLayer({ userId: "u1", workspaceId: "pending" }, storage)),
      );
      yield* WorkspaceSnapshotQuery.get({ workspaceId: "" }).pipe(
        Effect.provide(makeSessionQueryLayer({ userId: "", workspaceId: "" }, storage)),
      );

      assert.deepStrictEqual(
        [...local.keys()],
        [],
        "Unauthenticated or workspace-pending boots must never write cache entries to localStorage",
      );
    }),
  );

  it.effect(
    "prevents delayed QueryPersistence flushes from re-writing evicted entries after sign-out or workspace erasure",
    () =>
      Effect.gen(function* () {
        const local = new Map<string, string>();
        const storage = makeMemoryStorage(local);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const env = yield* Layer.build(
              makeSessionQueryLayer({ userId: "u1", workspaceId: "ws1" }, storage),
            );
            yield* WorkspaceSnapshotQuery.get({ workspaceId: "ws1" }).pipe(Effect.provide(env));
            // Evict while the batched write is still pending before scope close flushes.
            clearUserPersistence("u1", storage);
          }),
        );

        assert.deepStrictEqual(
          [...local.keys()],
          [],
          "Delayed QueryPersistence flush must not resurrect evicted user entries in localStorage",
        );
      }),
  );

  it.effect(
    "evicts JSON-keyed QueryPersistence entries on sign-out, account deletion, and session expiry in App",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const userId = snapshot.account.id;
        const workspaceId = snapshot.activeWorkspaceId;
        assert.isDefined(userId);
        assert.isAbove(userId.length, 0);
        assert.isAbove(workspaceId.length, 0);

        const appLayer = (url: string) =>
          Layer.mergeAll(
            Router.memory({ routes: AppRoute, url }),
            WorkspaceSnapshotQuery.layerSample,
            makeAppPersistenceLayer({ userId, workspaceId }),
          );

        // 1. Sign-out evicts signed-in user's JSON-array QueryPersistence key while keeping other user + prefs.
        const signOutLocal = new Map<string, string>([
          [THEME_STORAGE_KEY, "dark"],
          [ANALYTICS_CONSENT_STORAGE_KEY, '{"choice":"declined"}'],
          [`peal:${userId}:${workspaceId}:meta`, '{"logoColor":"#415eee"}'],
          [queryKeyFor({ userId, workspaceId }), '{"value":{}}'],
          [queryKeyFor({ userId: "other_user", workspaceId: "ws_other" }), '{"value":{}}'],
        ]);

        const signOutStory = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(appLayer("/northstar/publish")));
        signOutStory.loaded("persistedWorkspace", snapshot);

        withLiveBrowser(
          "/northstar/publish",
          () => {
            signOutStory.send(
              AppMessage.SignOutCompleted({
                error: null,
                ok: true,
                status: 200,
              }),
            );
          },
          signOutLocal,
        );
        signOutStory.resolve(AppNavigation.Login.replace(), "navigated");
        signOutStory.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        assert.isFalse(signOutLocal.has(queryKeyFor({ userId, workspaceId })));
        assert.isFalse(signOutLocal.has(`peal:${userId}:${workspaceId}:meta`));
        assert.isTrue(
          signOutLocal.has(queryKeyFor({ userId: "other_user", workspaceId: "ws_other" })),
        );
        assert.strictEqual(signOutLocal.get(THEME_STORAGE_KEY), "dark");
        assert.isTrue(signOutLocal.has(ANALYTICS_CONSENT_STORAGE_KEY));

        // 2. Session expiry evicts ALL users' JSON-array QueryPersistence keys.
        const expiryLocal = new Map<string, string>([
          [THEME_STORAGE_KEY, "dark"],
          [queryKeyFor({ userId, workspaceId }), '{"value":{}}'],
          [queryKeyFor({ userId: "other_user", workspaceId: "ws_other" }), '{"value":{}}'],
          [queryKeyFor({ userId: "anonymous", workspaceId: "pending" }, ""), '{"value":{}}'],
        ]);

        const expiryStory = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(appLayer("/northstar/publish")));
        expiryStory.loaded("persistedWorkspace", snapshot);

        withLiveBrowser(
          "/northstar/publish",
          () => {
            expiryStory.send(
              AppMessage.BrowserSessionHydrated({
                authenticated: false,
                billingEnabled: true,
                email: "",
                githubEnabled: false,
                googleEnabled: false,
                name: "",
                oauthProviders: null,
                sessionEpoch: expiryStory.model.sessionEpoch,
                sessions: [],
                twoFactorEnabled: false,
                userId: null,
                workspaces: [],
              }),
            );
          },
          expiryLocal,
        );
        expiryStory.resolve(
          AppNavigation.Login.replace({ search: { redirect: "/northstar/publish" } }),
          "navigated",
        );
        expiryStory.keepPending("persistedWorkspace");

        assert.deepStrictEqual([...expiryLocal.keys()], [THEME_STORAGE_KEY]);

        // 3. Account deletion evicts signed-in user's JSON-array QueryPersistence key and analytics consent.
        const deleteLocal = new Map<string, string>([
          [THEME_STORAGE_KEY, "dark"],
          [ANALYTICS_CONSENT_STORAGE_KEY, '{"choice":"granted"}'],
          [queryKeyFor({ userId, workspaceId }), '{"value":{}}'],
        ]);

        const deleteStory = yield* Story.make(App, {
          route: AppRoute.AccountSettings(),
        }).pipe(Effect.provide(appLayer("/account")));
        deleteStory.loaded("persistedWorkspace", snapshot);

        withLiveBrowser(
          "/account",
          () => {
            deleteStory.send(
              AppMessage.AccountDeletedRemote({
                error: null,
                ok: true,
              }),
            );
          },
          deleteLocal,
        );
        deleteStory.resolve(AppNavigation.Login.replace(), "navigated");
        deleteStory.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        assert.deepStrictEqual([...deleteLocal.keys()], [THEME_STORAGE_KEY]);
      }),
  );
});
