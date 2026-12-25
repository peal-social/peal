import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import { Router, Subscription } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { bootRuntimeConfig, resetRuntimeConfig } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  hydrateAuthenticatedBundle,
  LoadBrowserSessionCommand,
  SignOutSessionCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { accountSessionsSubscription } from "../src/app/handlers/auth.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceRecord,
  makeEmptyWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const wsA = makeEmptyWorkspaceRecord({ id: "ws_a", name: "Workspace A", slug: "ws_a" });

const urlOfFetchInput = (input: Parameters<typeof fetch>[0]): string => {
  if (Predicate.isString(input)) {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }

  return input.url;
};

const inLiveBrowser = <A, E, R>(pathname: string, run: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
          location: {
            assign: () => undefined,
            href: `https://app.peal.example${pathname}`,
            origin: "https://app.peal.example",
            pathname,
            protocol: "https:",
            search: "",
          },
          sessionStorage: {
            getItem: () => null,
            removeItem: () => undefined,
            setItem: () => undefined,
          },
        },
        writable: true,
      });

      return previous;
    }),
    () => run,
    (previous) =>
      Effect.sync(() => {
        if (previous === undefined) {
          const globals: { window?: Window & typeof globalThis } = globalThis;
          delete globals.window;
        } else {
          Object.defineProperty(globalThis, "window", previous);
        }
      }),
  );

const testLayer = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_1", "ws_a"),
  );

const signedInBundle = () => ({
  billingEnabled: false,
  oauthProviders: null,
  runtimeConfig: null,
  session: {
    authenticated: true as const,
    currentSessionId: "sess_current",
    currentSessionToken: "tok_current",
    user: {
      email: "alex@peal.example",
      emailVerified: true,
      id: "user_1",
      name: "Alex",
      twoFactorEnabled: false,
    },
    workspaces: [{ id: "ws_a", role: "owner" as const }],
  },
  sessionError: null,
  sessions: [],
  workspaces: [wsA],
});

const rawBetterAuthSessions = [
  {
    createdAt: "2026-12-18T10:00:00.000Z",
    id: "sess_other",
    ipAddress: "198.51.100.1",
    token: "tok_other",
    updatedAt: "2026-12-18T10:00:00.000Z",
    userAgent: "Safari/27.2",
  },
  {
    createdAt: "2026-12-20T10:00:00.000Z",
    id: "sess_current",
    ipAddress: "198.51.100.2",
    token: "tok_current",
    updatedAt: "2026-12-20T10:00:00.000Z",
    userAgent: "Chrome/132.0",
  },
] as const;

const runSubscriptionWithMockFetch = async (
  model: Parameters<typeof accountSessionsSubscription>[0],
) => {
  let listSessionsCalls = 0;
  const originalFetch = globalThis.fetch;

  const mockFetch: typeof fetch = (input) => {
    const url = urlOfFetchInput(input);
    if (url.endsWith("/api/config")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            billingEnabled: false,
            posthogHost: "https://eu.i.posthog.com",
            posthogProxyPath: "/api/telemetry/ph",
            posthogPublicKey: null,
            providers: { github: false, google: false, saml: false },
          }),
          { headers: { "content-type": "application/json" }, status: 200 },
        ),
      );
    }

    if (url === "https://api.peal.example/api/auth/list-sessions") {
      listSessionsCalls += 1;

      return Promise.resolve(
        new Response(JSON.stringify(rawBetterAuthSessions), {
          headers: { "content-type": "application/json" },
          status: 200,
        }),
      );
    }

    return Promise.resolve(new Response("Not found", { status: 404 }));
  };

  resetRuntimeConfig();
  globalThis.fetch = mockFetch;

  try {
    await bootRuntimeConfig();
    const sub = accountSessionsSubscription(model);
    if (sub === false) {
      throw new Error("Expected accountSessions subscription to be active");
    }
    const messages = await Effect.runPromise(Stream.runCollect(sub.stream));

    return {
      key: sub.key,
      listSessionsCalls,
      messages,
    };
  } finally {
    resetRuntimeConfig();
    globalThis.fetch = originalFetch;
  }
};

describe("R3-4a lazy-load account sessions", () => {
  for (const bootPath of ["/", "/ws_a/publish"]) {
    it(`does not fetch GET /api/auth/list-sessions during hydrateAuthenticatedBundle on ${bootPath}`, async () => {
      let listSessionsCalls = 0;
      const originalFetch = globalThis.fetch;
      const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");

      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
          location: {
            href: `https://app.peal.example${bootPath}`,
            origin: "https://app.peal.example",
            pathname: bootPath,
            protocol: "https:",
            search: "",
          },
          sessionStorage: {
            getItem: () => null,
            removeItem: () => undefined,
            setItem: () => undefined,
          },
        },
        writable: true,
      });

      const mockFetch: typeof fetch = (input) => {
        const url = urlOfFetchInput(input);

        if (url.endsWith("/api/config")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                apiUrl: "https://api.peal.example",
                appUrl: "https://app.peal.example",
                billingEnabled: false,
                posthogHost: "https://eu.i.posthog.com",
                posthogProxyPath: "/api/telemetry/ph",
                posthogPublicKey: null,
                providers: { github: false, google: false, saml: false },
              }),
              { headers: { "content-type": "application/json" }, status: 200 },
            ),
          );
        }

        if (url === "https://api.peal.example/api/session") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                authenticated: true,
                currentSessionId: "sess_current",
                currentSessionToken: "tok_current",
                linkedProviders: [],
                user: {
                  email: "alex@peal.example",
                  emailVerified: true,
                  id: "user_1",
                  name: "Alex",
                  twoFactorEnabled: false,
                },
                workspaces: [{ id: "ws_a", role: "owner" }],
              }),
              { headers: { "content-type": "application/json" }, status: 200 },
            ),
          );
        }

        if (url === "https://api.peal.example/api/oauth/providers") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ads: {
                  google: { configured: false, developerTokenConfigured: false },
                  meta: { configured: false, developerTokenConfigured: false },
                },
                social: {
                  bluesky: { configured: true, mode: "app-password" },
                  facebook: { configured: false, mode: "oauth" },
                  instagram: { configured: false, mode: "oauth" },
                  linkedin: { configured: false, mode: "oauth" },
                  threads: { configured: false, mode: "oauth" },
                  tiktok: { configured: false, mode: "oauth" },
                  x: { configured: false, mode: "oauth" },
                  youtube: { configured: false, mode: "oauth" },
                },
              }),
              { headers: { "content-type": "application/json" }, status: 200 },
            ),
          );
        }

        if (url === "https://api.peal.example/api/auth/list-sessions") {
          listSessionsCalls += 1;

          return Promise.resolve(
            new Response(JSON.stringify(rawBetterAuthSessions), {
              headers: { "content-type": "application/json" },
              status: 200,
            }),
          );
        }

        return Promise.resolve(new Response("Not found", { status: 404 }));
      };

      resetRuntimeConfig();
      globalThis.fetch = mockFetch;

      try {
        const bundle = await hydrateAuthenticatedBundle();
        assert.strictEqual(bundle.session?.authenticated, true);
        assert.strictEqual(bundle.session?.currentSessionId, "sess_current");
        assert.strictEqual(bundle.session?.currentSessionToken, "tok_current");
        assert.strictEqual(listSessionsCalls, 0);
      } finally {
        resetRuntimeConfig();
        globalThis.fetch = originalFetch;
        if (originalWindowDescriptor !== undefined) {
          Object.defineProperty(globalThis, "window", originalWindowDescriptor);
        } else {
          Object.defineProperty(globalThis, "window", {
            configurable: true,
            value: undefined,
            writable: true,
          });
        }
      }
    });
  }

  it.effect(
    "loads sessions on direct URL boot at /account/settings/security, shows loading state, and marks This device",
    () =>
      inLiveBrowser(
        "/account/settings/security",
        Effect.gen(function* () {
          const expectedKey = Subscription.keyOf("accountSessions", "0:user_1");

          // Model + subscription stream verification (counts actual GET /api/auth/list-sessions)
          const story = yield* Story.make(App, {
            route: AppRoute.AccountSettingsSecurity(),
          }).pipe(Effect.provide(testLayer("/account/settings/security")));

          story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          story.resolve(LoadBrowserSessionCommand.make({}), signedInBundle());
          story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          assert.strictEqual(story.model.currentSessionId, "sess_current");
          assert.strictEqual(story.model.currentSessionToken, "tok_current");
          assert.strictEqual(story.model.accountSessionsStatus, "loading");
          assert.isTrue(story.subscriptions.includes(expectedKey));

          const run = yield* Effect.promise(() => runSubscriptionWithMockFetch(story.model));
          assert.strictEqual(run.listSessionsCalls, 1);
          assert.strictEqual(run.key, expectedKey);
          const loadedMsg = run.messages[0];
          assert.isDefined(loadedMsg);

          story.subscription(expectedKey, loadedMsg);

          assert.strictEqual(story.model.accountSessionsStatus, "loaded");
          assert.strictEqual(story.model.snapshot.account.sessions.length, 2);
          assert.strictEqual(story.model.snapshot.account.sessions[0]?.id, "tok_current");
          assert.strictEqual(story.model.snapshot.account.sessions[0]?.current, true);
          assert.strictEqual(story.model.snapshot.account.sessions[1]?.id, "tok_other");
          assert.strictEqual(story.model.snapshot.account.sessions[1]?.current, false);

          // View verification via HtmlScene
          const scene = yield* HtmlScene.make(App, {
            route: AppRoute.AccountSettingsSecurity(),
          }).pipe(Effect.provide(testLayer("/account/settings/security")));

          scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          scene.resolve(LoadBrowserSessionCommand.make({}), signedInBundle());
          scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          scene.expect(Locator.text("Loading active sessions…")).toExist();
          scene.expect(Locator.text("No active sessions found for this account.")).toBeAbsent();
          assert.isTrue(scene.subscriptions.includes(expectedKey));

          scene.subscription(expectedKey, loadedMsg);

          scene.expect(Locator.text("Loading active sessions…")).toBeAbsent();
          scene.expect(Locator.text("This device")).toExist();
          scene.expect(HtmlLocator.role("button", { name: "Sign out" })).toHaveCount(1);
          scene
            .expect(HtmlLocator.role("button", { name: "Sign out all other sessions" }))
            .toExist();
        }),
      ),
  );

  it.effect(
    "skips accountSessions subscription on /:ws/publish and lazy-loads on SPA navigation to /account/settings/security",
    () =>
      inLiveBrowser(
        "/ws_a/publish",
        Effect.gen(function* () {
          const publishRoute = AppRoute.Publish({ params: { workspace: "ws_a" } });
          const expectedKey = Subscription.keyOf("accountSessions", "0:user_1");

          const story = yield* Story.make(App, { route: publishRoute }).pipe(
            Effect.provide(testLayer("/ws_a/publish")),
          );

          story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          story.resolve(LoadBrowserSessionCommand.make({}), signedInBundle());
          story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          assert.strictEqual(story.model.accountSessionsStatus, "idle");
          assert.strictEqual(story.model.currentSessionId, "sess_current");
          assert.strictEqual(story.model.currentSessionToken, "tok_current");
          assert.isFalse(story.subscriptions.some((key) => key.startsWith("accountSessions:")));

          story.send(AppMessage.ChangedRoute({ route: AppRoute.AccountSettingsSecurity() }));
          assert.strictEqual(story.model.accountSessionsStatus, "loading");
          assert.isTrue(story.subscriptions.includes(expectedKey));

          const run = yield* Effect.promise(() => runSubscriptionWithMockFetch(story.model));
          assert.strictEqual(run.listSessionsCalls, 1);
          const loadedMsg = run.messages[0];
          assert.isDefined(loadedMsg);

          story.subscription(expectedKey, loadedMsg);
          assert.strictEqual(story.model.accountSessionsStatus, "loaded");
          assert.strictEqual(story.model.snapshot.account.sessions[0]?.id, "tok_current");
          assert.strictEqual(story.model.snapshot.account.sessions[0]?.current, true);

          // View verification for SPA navigation via HtmlScene
          const scene = yield* HtmlScene.make(App, { route: publishRoute }).pipe(
            Effect.provide(testLayer("/ws_a/publish")),
          );
          scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          scene.resolve(LoadBrowserSessionCommand.make({}), signedInBundle());
          scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          assert.isFalse(scene.subscriptions.some((key) => key.startsWith("accountSessions:")));

          scene.subscription(
            "effect/ui/Router",
            AppMessage.ChangedRoute({ route: AppRoute.AccountSettingsSecurity() }),
          );

          scene.expect(Locator.text("Loading active sessions…")).toExist();
          scene.expect(Locator.text("No active sessions found for this account.")).toBeAbsent();
          assert.isTrue(scene.subscriptions.includes(expectedKey));

          scene.subscription(expectedKey, loadedMsg);
          scene.expect(Locator.text("Loading active sessions…")).toBeAbsent();
          scene.expect(Locator.text("This device")).toExist();
        }),
      ),
  );

  it.effect(
    "shows error state when list-sessions fails, ignores stale epochs, and resets session identity on sign-out",
    () =>
      inLiveBrowser(
        "/account/settings/security",
        Effect.gen(function* () {
          const expectedKey = Subscription.keyOf("accountSessions", "0:user_1");

          const scene = yield* HtmlScene.make(App, {
            route: AppRoute.AccountSettingsSecurity(),
          }).pipe(Effect.provide(testLayer("/account/settings/security")));

          scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          scene.resolve(LoadBrowserSessionCommand.make({}), signedInBundle());
          scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          // Stale sessionEpoch message is ignored
          scene.subscription(
            expectedKey,
            AppMessage.AccountSessionsLoaded({
              items: [...rawBetterAuthSessions],
              sessionEpoch: 999,
            }),
          );
          scene.expect(Locator.text("Loading active sessions…")).toExist();

          // Null payload sets error status and shows error copy instead of empty copy
          scene.subscription(
            expectedKey,
            AppMessage.AccountSessionsLoaded({
              items: null,
              sessionEpoch: 0,
            }),
          );
          scene.expect(Locator.text("Could not load active sessions.")).toExist();
          scene.expect(Locator.text("No active sessions found for this account.")).toBeAbsent();

          // Sign out clears currentSessionId, currentSessionToken, and accountSessionsStatus
          const story = yield* Story.make(App, {
            route: AppRoute.AccountSettingsSecurity(),
          }).pipe(Effect.provide(testLayer("/account/settings/security")));
          story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          story.resolve(LoadBrowserSessionCommand.make({}), signedInBundle());
          story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          story.send(
            AppMessage.AccountSessionsLoaded({
              items: [...rawBetterAuthSessions],
              sessionEpoch: story.model.sessionEpoch,
            }),
          );
          assert.strictEqual(story.model.accountSessionsStatus, "loaded");
          assert.strictEqual(story.model.currentSessionId, "sess_current");
          assert.strictEqual(story.model.currentSessionToken, "tok_current");

          story.send(AppMessage.SignedOut());
          story.resolve(SignOutSessionCommand.make(), { data: {}, ok: true });
          story.resolve(AppNavigation.Login.replace(), "navigated");
          story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          assert.strictEqual(story.model.currentSessionId, null);
          assert.strictEqual(story.model.currentSessionToken, null);
          assert.strictEqual(story.model.accountSessionsStatus, "idle");
          assert.strictEqual(story.model.snapshot.account.sessions.length, 0);
          assert.isFalse(story.subscriptions.some((key) => key.startsWith("accountSessions:")));
        }),
      ),
  );

  it.effect("persists currentSessionId and currentSessionToken after EmailAuthCompleted", () =>
    inLiveBrowser(
      "/login",
      Effect.gen(function* () {
        const story = yield* Story.make(App, {
          route: AppRoute.Login({ search: {} }),
        }).pipe(Effect.provide(testLayer("/login")));

        story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
        story.resolve(LoadBrowserSessionCommand.make({}), {
          billingEnabled: false,
          oauthProviders: null,
          runtimeConfig: null,
          session: { authenticated: false, user: null, workspaces: [] },
          sessionError: null,
          sessions: [],
          workspaces: [],
        });
        story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        story.send(
          AppMessage.EmailAuthCompleted({
            authenticated: true,
            billingEnabled: false,
            currentSessionId: "sess_current",
            currentSessionToken: "tok_current",
            email: "alex@peal.example",
            error: null,
            githubEnabled: false,
            googleEnabled: false,
            name: "Alex",
            oauthProviders: null,
            ok: true,
            sessions: [],
            twoFactorEnabled: false,
            twoFactorRequired: false,
            userId: "user_1",
            workspaces: [wsA],
          }),
        );
        story.resolve(
          AppNavigation.Publish.replace({ params: { workspace: "ws_a" } }),
          "navigated",
        );
        story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        assert.strictEqual(story.model.currentSessionId, "sess_current");
        assert.strictEqual(story.model.currentSessionToken, "tok_current");
        assert.strictEqual(story.model.accountSessionsStatus, "idle");

        story.send(AppMessage.ChangedRoute({ route: AppRoute.AccountSettingsSecurity() }));
        assert.strictEqual(story.model.accountSessionsStatus, "loading");

        story.send(
          AppMessage.AccountSessionsLoaded({
            items: [...rawBetterAuthSessions],
            sessionEpoch: story.model.sessionEpoch,
          }),
        );
        assert.strictEqual(story.model.accountSessionsStatus, "loaded");
        assert.strictEqual(story.model.snapshot.account.sessions[0]?.id, "tok_current");
        assert.strictEqual(story.model.snapshot.account.sessions[0]?.current, true);
      }),
    ),
  );
});
