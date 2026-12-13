import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { App } from "../src/App.ts";
import {
  makeAuthCommandsLayer,
  OfflineAuthCommandsLayer,
  SignInCommand,
  VerifySessionCommand,
} from "../src/auth/commands.ts";
import {
  broadcastAuthEvent,
  clearSessionHint,
  fetchCurrentSessionEffect,
  handleDomainRefusalEffect,
  readSessionHint,
  signInEmailEffect,
  signOutEffect,
  signUpEmailEffect,
  writeSessionHint,
  type SessionUser,
} from "../src/auth/session.ts";
import { AppRoute } from "../src/routes.ts";
import { OfflineConnectCommandsLayer, PENDING_OAUTH_STORAGE_KEY } from "../src/sync/connect.ts";
import {
  DEFAULT_MAX_AGE_MS,
  makeIdbKeyValueStore,
  makeMemoryIdbBackend,
  resetPurgeBarrierForTests,
  workspaceCachePrefix,
} from "../src/sync/idb-kvs.ts";
import { DefaultTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const DefaultTestDomainsAndConnectLayer = Layer.merge(
  DefaultTestWorkspaceDomainsLayer,
  OfflineConnectCommandsLayer,
);

const sampleUser: SessionUser = {
  id: "user-alice",
  email: "alice@example.com",
  name: "Alice Martin",
  image: null,
  impersonatedBy: null,
};

const impersonatedUser: SessionUser = {
  ...sampleUser,
  id: "user-customer",
  impersonatedBy: "staff-admin",
};

const makeKvsKey = (userId: string, workspaceId: string, query = "publishing/List") =>
  JSON.stringify([workspaceCachePrefix(userId, workspaceId), query, "{}"]);

const makeValidCacheValue = (label: string) =>
  JSON.stringify({ value: [label], timestamp: 0, savedAt: 0 });

const requestUrlOf = (input: Parameters<typeof fetch>[0]): string => {
  if (Schema.is(Schema.String)(input)) return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

const waitMacrotask: Effect.Effect<void> = Effect.callback<void>((resume) => {
  const timer = setTimeout(() => resume(Effect.void), 15);
  return Effect.sync(() => clearTimeout(timer));
});

const installWindowShimIfNeeded = (): (() => void) => {
  if (typeof globalThis.window !== "undefined") {
    return () => {};
  }
  const localMap = new Map<string, string>();
  const sessionMap = new Map<string, string>();
  const target = new EventTarget();
  const makeStorage = (map: Map<string, string>): Storage => ({
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, String(value));
    },
  });
  const windowShim = {
    localStorage: makeStorage(localMap),
    sessionStorage: makeStorage(sessionMap),
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
  const hadStorageEvent = Predicate.isFunction(globalThis.StorageEvent);
  class StorageEventShim extends Event {
    readonly key: string | null;
    readonly newValue: string | null;
    constructor(
      type: string,
      init?: { readonly key?: string | null; readonly newValue?: string | null },
    ) {
      super(type);
      this.key = init?.key ?? null;
      this.newValue = init?.newValue ?? null;
    }
  }
  Object.defineProperty(globalThis, "window", {
    value: windowShim,
    configurable: true,
    writable: true,
  });
  if (!hadStorageEvent) {
    Object.defineProperty(globalThis, "StorageEvent", {
      value: StorageEventShim,
      configurable: true,
      writable: true,
    });
  }
  return () => {
    Reflect.deleteProperty(globalThis, "window");
    if (!hadStorageEvent) {
      Reflect.deleteProperty(globalThis, "StorageEvent");
    }
  };
};

describe("peal-web render-first auth, session hints, refusal cleanup, and LoginScreen", () => {
  let restoreWindow = () => {};

  beforeAll(() => {
    restoreWindow = installWindowShimIfNeeded();
  });

  afterAll(() => {
    restoreWindow();
  });
  it("reads, expires (> 7d), rejects impersonated users, and clears corrupt peal:session-hint", () => {
    clearSessionHint();
    expect(readSessionHint()).toBeNull();

    const now = 1_750_000_000_000;
    writeSessionHint({ user: sampleUser, lastWorkspaceSlug: "studio", savedAt: now });
    expect(readSessionHint(now + 1000)).toEqual({
      user: sampleUser,
      lastWorkspaceSlug: "studio",
      savedAt: now,
    });

    // Impersonated user NEVER persists to localStorage and clears any prior hint
    writeSessionHint({ user: impersonatedUser, lastWorkspaceSlug: "studio", savedAt: now });
    expect(readSessionHint(now + 1000)).toBeNull();
    expect(window.localStorage.getItem("peal:session-hint")).toBeNull();

    // Manually injected impersonated hint is discarded on read
    window.localStorage.setItem(
      "peal:session-hint",
      JSON.stringify({ user: impersonatedUser, lastWorkspaceSlug: "studio", savedAt: now }),
    );
    expect(readSessionHint(now + 1000)).toBeNull();
    expect(window.localStorage.getItem("peal:session-hint")).toBeNull();

    // Expired hint returns null and clears localStorage
    writeSessionHint({ user: sampleUser, lastWorkspaceSlug: "studio", savedAt: now });
    expect(readSessionHint(now + DEFAULT_MAX_AGE_MS + 1)).toBeNull();
    expect(readSessionHint(now + 1000)).toBeNull();

    // Corrupt JSON returns null and self-heals
    window.localStorage.setItem("peal:session-hint", "{corrupt");
    expect(readSessionHint()).toBeNull();
    expect(window.localStorage.getItem("peal:session-hint")).toBeNull();
  });

  it("clears peal:auth:event immediately from localStorage after broadcasting", () => {
    broadcastAuthEvent({ _tag: "SignedOut", userId: "user-alice" });
    expect(window.localStorage.getItem("peal:auth:event")).toBeNull();
  });

  it.effect("preserves name, email, and password fields in sign-up and sign-in JSON payloads", () =>
    Effect.gen(function* () {
      const sentBodies: Array<{ readonly url: string; readonly body: unknown }> = [];
      const authFetch: typeof fetch = async (input, init) => {
        const body: unknown = Schema.is(Schema.String)(init?.body) ? JSON.parse(init.body) : null;
        sentBodies.push({ url: requestUrlOf(input), body });
        return new Response(JSON.stringify({ user: sampleUser }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };

      const signInResult = yield* signInEmailEffect(
        { email: "alice@example.com", password: Redacted.make("synthetic-pass-1") },
        { fetchImpl: authFetch },
      );
      expect(signInResult._tag).toBe("Ok");

      const signUpResult = yield* signUpEmailEffect(
        {
          name: "Alice Martin",
          email: "alice@example.com",
          password: Redacted.make("synthetic-pass-2"),
        },
        { fetchImpl: authFetch },
      );
      expect(signUpResult._tag).toBe("Ok");

      expect(sentBodies).toEqual([
        {
          url: "/api/auth/sign-in/email",
          body: { email: "alice@example.com", password: "synthetic-pass-1" },
        },
        {
          url: "/api/auth/sign-up/email",
          body: {
            name: "Alice Martin",
            email: "alice@example.com",
            password: "synthetic-pass-2",
          },
        },
      ]);
    }),
  );

  it.effect(
    "distinguishes Authenticated, Unauthenticated, and Offline (including malformed JSON and empty impersonatedBy)",
    () =>
      Effect.gen(function* () {
        const okFetch: typeof fetch = async () =>
          new Response(
            JSON.stringify({
              session: { impersonatedBy: "staff-1" },
              user: { id: "u1", email: "u1@example.com", name: "User One", image: null },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        const auth = yield* fetchCurrentSessionEffect({ fetchImpl: okFetch });
        expect(auth).toEqual({
          _tag: "Authenticated",
          user: {
            id: "u1",
            email: "u1@example.com",
            name: "User One",
            image: null,
            impersonatedBy: "staff-1",
          },
        });

        // Empty string impersonatedBy normalizes to null
        const emptyImpFetch: typeof fetch = async () =>
          new Response(
            JSON.stringify({
              session: { impersonatedBy: "" },
              user: { id: "u1", email: "u1@example.com", name: "User One", image: null },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        const normalized = yield* fetchCurrentSessionEffect({ fetchImpl: emptyImpFetch });
        expect(normalized._tag === "Authenticated" && normalized.user.impersonatedBy).toBeNull();

        const unauthFetch: typeof fetch = async () => new Response("null", { status: 200 });
        const unauth = yield* fetchCurrentSessionEffect({ fetchImpl: unauthFetch });
        expect(unauth).toEqual({
          _tag: "Unauthenticated",
        });

        const forbiddenFetch: typeof fetch = async () => new Response("", { status: 401 });
        const forbidden = yield* fetchCurrentSessionEffect({ fetchImpl: forbiddenFetch });
        expect(forbidden).toEqual({
          _tag: "Unauthenticated",
        });

        // Non-null malformed JSON on 200 must degrade to Offline (never wipe cache)
        const malformedFetch: typeof fetch = async () =>
          new Response(JSON.stringify({ proxyError: true }), { status: 200 });
        const malformed = yield* fetchCurrentSessionEffect({ fetchImpl: malformedFetch });
        expect(malformed).toEqual({
          _tag: "Offline",
        });

        const serverDownFetch: typeof fetch = async () => new Response("", { status: 503 });
        const serverDown = yield* fetchCurrentSessionEffect({ fetchImpl: serverDownFetch });
        expect(serverDown).toEqual({
          _tag: "Offline",
        });

        const networkErrorFetch: typeof fetch = async () => {
          throw new Error("ECONNRESET");
        };
        const networkError = yield* fetchCurrentSessionEffect({ fetchImpl: networkErrorFetch });
        expect(networkError).toEqual({
          _tag: "Offline",
        });
      }),
  );

  it.effect(
    "scopes refusal purges (Unauthorized vs WorkspaceNotFound) and signOutEffect write barrier",
    () =>
      Effect.gen(function* () {
        resetPurgeBarrierForTests();
        const backend = makeMemoryIdbBackend(
          new Map([
            [makeKvsKey("user-alice", "ws-1"), "ws1-data"],
            [makeKvsKey("user-alice", "ws-2"), "ws2-data"],
            [makeKvsKey("user-bob", "ws-1"), "bob-data"],
          ]),
        );
        const staleStore = makeIdbKeyValueStore(backend);

        writeSessionHint({
          user: sampleUser,
          lastWorkspaceSlug: "studio",
          savedAt: Date.now(),
        });

        // WorkspaceNotFound removes ONLY ws-1, leaving ws-2 and session hint intact
        yield* handleDomainRefusalEffect({
          refusalTag: "WorkspaceNotFound",
          userId: "user-alice",
          workspaceId: "ws-1",
          backend,
        });
        expect(backend.entries.has(makeKvsKey("user-alice", "ws-1"))).toBe(false);
        expect(backend.entries.has(makeKvsKey("user-alice", "ws-2"))).toBe(true);
        expect(readSessionHint()).not.toBeNull();

        // Unauthorized purges ALL remaining workspaces for user-alice, clears hint & pending OAuth context
        window.sessionStorage.setItem(PENDING_OAUTH_STORAGE_KEY, '{"workspaceSlug":"studio"}');
        yield* handleDomainRefusalEffect({
          refusalTag: "Unauthorized",
          userId: "user-alice",
          backend,
        });
        expect(backend.entries.has(makeKvsKey("user-alice", "ws-2"))).toBe(false);
        expect(backend.entries.has(makeKvsKey("user-bob", "ws-1"))).toBe(true);
        expect(readSessionHint()).toBeNull();
        expect(window.sessionStorage.getItem(PENDING_OAUTH_STORAGE_KEY)).toBeNull();

        // signOutEffect also purges user entries, arms write barrier, clears hint + pending OAuth, and posts sign-out
        window.sessionStorage.setItem(PENDING_OAUTH_STORAGE_KEY, '{"workspaceSlug":"studio"}');
        const bobStore = makeIdbKeyValueStore(backend);
        const calledPaths: Array<string> = [];
        const mockFetch: typeof fetch = async (input) => {
          calledPaths.push(requestUrlOf(input));
          return new Response("{}", { status: 200 });
        };

        yield* signOutEffect({ userId: "user-bob", backend, fetchImpl: mockFetch });
        expect(backend.entries.has(makeKvsKey("user-bob", "ws-1"))).toBe(false);
        expect(window.sessionStorage.getItem(PENDING_OAUTH_STORAGE_KEY)).toBeNull();
        expect(calledPaths).toEqual(["/api/auth/sign-out"]);

        // Active impersonated session verification (no prior user switch) preserves pending OAuth context,
        // while cross-tab SwitchedUser -> Authenticated(sampleUser) clears it solely via VerifySessionCommand(purgeUserId)
        clearSessionHint();
        window.sessionStorage.setItem(PENDING_OAUTH_STORAGE_KEY, '{"workspaceSlug":"studio"}');
        let releaseSwitchFetch: (() => void) | null = null;
        let pendingDuringSwitchFetch: string | null | undefined = undefined;
        let sessionCalls = 0;
        const impersonatedFetch: typeof fetch = async (input) => {
          const url = requestUrlOf(input);
          if (url.endsWith("/api/auth/get-session")) {
            sessionCalls += 1;
            if (sessionCalls === 1) {
              return new Response(
                JSON.stringify({
                  session: { impersonatedBy: impersonatedUser.impersonatedBy },
                  user: impersonatedUser,
                }),
                { status: 200, headers: { "content-type": "application/json" } },
              );
            }
            // Capture pending OAuth value BEFORE Verified(Authenticated) runs (PurgeAuthCacheCommand is never called here)
            pendingDuringSwitchFetch = window.sessionStorage.getItem(PENDING_OAUTH_STORAGE_KEY);
            await new Promise<void>((resolve) => {
              releaseSwitchFetch = resolve;
            });
            return new Response(
              JSON.stringify({
                session: { impersonatedBy: null },
                user: sampleUser,
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("{}", { status: 200 });
        };
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
          expect(readSessionHint()).toBeNull();
          expect(window.sessionStorage.getItem(PENDING_OAUTH_STORAGE_KEY)).toBe(
            '{"workspaceSlug":"studio"}',
          );
          // Cross-tab account switch clears pending OAuth context via VerifySessionCommand(purgeUserId)
          window.dispatchEvent(
            new StorageEvent("storage", {
              key: "peal:auth:event",
              newValue: JSON.stringify({
                id: "ext-switch-oauth-1",
                senderId: "other-tab",
                event: {
                  _tag: "SwitchedUser",
                  previousUserId: impersonatedUser.id,
                  nextUserId: sampleUser.id,
                },
              }),
            }),
          );
          yield* play.expect(HtmlLocator.role("status")).toHaveText("Opening workspace…");
          expect(pendingDuringSwitchFetch).toBeNull();
          expect(window.sessionStorage.getItem(PENDING_OAUTH_STORAGE_KEY)).toBeNull();
          releaseSwitchFetch?.();
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
          expect(readSessionHint()?.user.id).toBe(sampleUser.id);
          expect(window.sessionStorage.getItem(PENDING_OAUTH_STORAGE_KEY)).toBeNull();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/posts" }),
            makeAuthCommandsLayer({ backend, fetchImpl: impersonatedFetch }),
            DefaultTestDomainsAndConnectLayer,
          ]),
        );

        // Late flush from pre-sign-out stores cannot resurrect purged data
        yield* staleStore.set(makeKvsKey("user-alice", "ws-2"), "zombie");
        yield* bobStore.set(makeKvsKey("user-bob", "ws-1"), "zombie");
        expect(backend.entries.size).toBe(0);
      }),
  );

  it.effect(
    "completes end-to-end LoginScreen sign-in, exposes Sign out across DesktopRail, TabletSidebarDrawer, & CommandPalette, and purges IDB",
    () => {
      resetPurgeBarrierForTests();
      clearSessionHint();

      const backend = makeMemoryIdbBackend(
        new Map([[makeKvsKey("user-alice", "ws-1"), "cached-posts"]]),
      );

      let signedIn = false;
      const mockFetch: typeof fetch = async (input) => {
        const url = requestUrlOf(input);
        if (url.endsWith("/api/auth/get-session")) {
          return signedIn
            ? new Response(
                JSON.stringify({ session: { impersonatedBy: null }, user: sampleUser }),
                { status: 200, headers: { "content-type": "application/json" } },
              )
            : new Response("null", { status: 200 });
        }
        if (url.endsWith("/api/auth/sign-in/email")) {
          signedIn = true;
          return new Response(JSON.stringify({ user: sampleUser }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.endsWith("/api/auth/sign-out")) {
          signedIn = false;
          return new Response("{}", { status: 200 });
        }
        return new Response("not found", { status: 404 });
      };

      return Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

        // 1. LoginScreen renders on /login
        yield* play
          .expect(HtmlLocator.role("heading", { name: "Sign in to Peal" }))
          .toHaveText("Sign in to Peal");

        // 2. Toggle to Create account and back to Sign in
        yield* play.click(HtmlLocator.role("button", { name: "Need an account? Create one" }));
        yield* play
          .expect(HtmlLocator.role("heading", { name: "Create your Peal account" }))
          .toHaveText("Create your Peal account");
        yield* play.click(HtmlLocator.role("button", { name: "Already have an account? Sign in" }));

        // 3. Empty submit shows accessible error alert
        yield* play.click(HtmlLocator.role("button", { name: "Sign in" }));
        yield* play
          .expect(HtmlLocator.role("alert"))
          .toHaveText("Please fill in all required fields.");

        // 4. Fill credentials and submit -> signs in, writes session hint, replaces route to /studio/posts
        yield* play.type(HtmlLocator.label("Email"), "alice@example.com");
        yield* play.type(HtmlLocator.label("Password"), "secret-password");
        yield* play.click(HtmlLocator.role("button", { name: "Sign in" }));

        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
        expect(readSessionHint()?.user.id).toBe("user-alice");

        // 5. Command Palette exposes Sign out while signed in
        yield* play.press("k", { meta: true });
        yield* play.type(HtmlLocator.role("combobox", { name: "Command palette" }), "sign out");
        yield* play.expect(HtmlLocator.role("option", { name: "Sign out" })).toHaveCount(1);
        yield* play.keydown(HtmlLocator.role("combobox", { name: "Command palette" }), "Escape");

        // 6. TabletSidebarDrawer / mobile drawer exposes Sign out -> purges IDB, clears hint, returns to /login
        yield* play.click(HtmlLocator.role("button", { name: "Open navigation menu" }));
        yield* play.click(HtmlLocator.role("button", { name: "Sign out" }));

        yield* play
          .expect(HtmlLocator.role("heading", { name: "Sign in to Peal" }))
          .toHaveText("Sign in to Peal");
        expect(readSessionHint()).toBeNull();
        expect(backend.entries.has(makeKvsKey("user-alice", "ws-1"))).toBe(false);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/login" }),
          makeAuthCommandsLayer({ fetchImpl: mockFetch, backend }),
          DefaultTestDomainsAndConnectLayer,
        ]),
      );
    },
  );

  it.effect(
    "guards stale boot VerifySessionCommand from clobbering a fresh sign-in and prevents unverified user:null login from entering workspace",
    () =>
      Effect.gen(function* () {
        resetPurgeBarrierForTests();
        clearSessionHint();

        // 1. Stale boot VerifySession resolves Unauthenticated AFTER fresh SignIn -> ignored by generation!
        const bootGate = yield* Deferred.make<void>();
        const backend = makeMemoryIdbBackend();
        const signInFetch: typeof fetch = async (input) => {
          const url = requestUrlOf(input);
          if (url.endsWith("/api/auth/sign-in/email")) {
            return new Response(JSON.stringify({ user: sampleUser }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("null", { status: 200 });
        };

        const customAuthLayer = Layer.merge(
          makeAuthCommandsLayer({ fetchImpl: signInFetch, backend }),
          VerifySessionCommand.toLayer(() =>
            Deferred.await(bootGate).pipe(Effect.as({ _tag: "Unauthenticated" } as const)),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play.type(HtmlLocator.label("Email"), "alice@example.com");
          yield* play.type(HtmlLocator.label("Password"), "secret-password");
          yield* play.click(HtmlLocator.role("button", { name: "Sign in" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

          // Late boot verification now resolves Unauthenticated — must NOT wipe fresh session
          yield* Deferred.succeed(bootGate, undefined);
          yield* Effect.yieldNow;

          expect(readSessionHint()?.user.id).toBe("user-alice");
          yield* play.click(HtmlLocator.role("button", { name: "Account menu" }));
          yield* play.expect(HtmlLocator.role("menuitem", { name: "Sign out" })).toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/login" }),
            customAuthLayer,
            DefaultTestDomainsAndConnectLayer,
          ]),
        );

        // 2. When /api/auth/sign-in/email returns 200 without `user` and get-session is Unauthenticated,
        // LoginScreen stays on /login with verification-required alert instead of stranding in workspace.
        clearSessionHint();
        const twoFactorFetch: typeof fetch = async (input) => {
          const url = requestUrlOf(input);
          if (url.endsWith("/api/auth/sign-in/email")) {
            return new Response(JSON.stringify({ twoFactorRedirect: true }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("null", { status: 200 });
        };

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.type(HtmlLocator.label("Email"), "alice@example.com");
          yield* play.type(HtmlLocator.label("Password"), "secret-password");
          yield* play.click(HtmlLocator.role("button", { name: "Sign in" }));

          yield* play
            .expect(HtmlLocator.role("heading", { name: "Sign in to Peal" }))
            .toHaveText("Sign in to Peal");
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Additional verification is required before signing in.");
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/login" }),
            makeAuthCommandsLayer({ fetchImpl: twoFactorFetch }),
            DefaultTestDomainsAndConnectLayer,
          ]),
        );
      }),
  );

  it.effect(
    "clears stale session hint and purges cached user data when background verification returns Unauthenticated or impersonated",
    () =>
      Effect.gen(function* () {
        resetPurgeBarrierForTests();
        writeSessionHint({
          user: sampleUser,
          lastWorkspaceSlug: "studio",
          savedAt: Date.now(),
        });
        const backend = makeMemoryIdbBackend(
          new Map([[makeKvsKey("user-alice", "ws-1"), "stale-posts"]]),
        );
        const unauthFetch: typeof fetch = async () => new Response("null", { status: 401 });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Sign in to Peal" }))
            .toHaveText("Sign in to Peal");

          expect(readSessionHint()).toBeNull();
          expect(backend.entries.has(makeKvsKey("user-alice", "ws-1"))).toBe(false);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/posts" }),
            makeAuthCommandsLayer({ fetchImpl: unauthFetch, backend }),
            DefaultTestDomainsAndConnectLayer,
          ]),
        );

        // Background verification returning an impersonated user clears localStorage hint
        writeSessionHint({
          user: sampleUser,
          lastWorkspaceSlug: "studio",
          savedAt: Date.now(),
        });
        const impFetch: typeof fetch = async () =>
          new Response(
            JSON.stringify({
              session: { impersonatedBy: "staff-admin" },
              user: {
                id: "user-customer",
                email: "customer@example.com",
                name: "Customer",
                image: null,
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );

        const verifyFiber = yield* Effect.forkChild(
          Effect.gen(function* () {
            const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
            yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
            expect(readSessionHint()).toBeNull();
          }).pipe(
            Effect.provide([
              TestHost.layer(),
              Router.memory({ routes: AppRoute, url: "/studio/posts" }),
              makeAuthCommandsLayer({ fetchImpl: impFetch, backend }),
              DefaultTestDomainsAndConnectLayer,
            ]),
          ),
        );
        yield* Fiber.join(verifyFiber);
      }),
  );

  it.effect(
    "suppresses BroadcastChannel self-echoes, deduplicates cross-tab storage deliveries, and purges prior user cache on account switch",
    () =>
      Effect.gen(function* () {
        resetPurgeBarrierForTests();
        clearSessionHint();

        const backend = makeMemoryIdbBackend(
          new Map([
            [makeKvsKey("user-alice", "ws-1"), makeValidCacheValue("alice-posts")],
            [makeKvsKey("user-bob", "ws-1"), makeValidCacheValue("bob-posts")],
          ]),
        );

        const bobUser: SessionUser = {
          id: "user-bob",
          email: "bob@example.com",
          name: "Bob Martin",
          image: null,
          impersonatedBy: null,
        };

        // Start signed in as Alice via hint, visiting /login to switch to Bob
        writeSessionHint({
          user: sampleUser,
          lastWorkspaceSlug: "studio",
          savedAt: Date.now(),
        });

        const switchFetch: typeof fetch = async (input) => {
          const url = requestUrlOf(input);
          if (url.endsWith("/api/auth/get-session")) {
            return new Response(
              JSON.stringify({ session: { impersonatedBy: null }, user: sampleUser }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.endsWith("/api/auth/sign-in/email")) {
            return new Response(JSON.stringify({ user: bobUser }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("{}", { status: 200 });
        };

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // Self-originated broadcast from this tab must NOT echo back and sign this tab out
          broadcastAuthEvent({ _tag: "SignedOut", userId: "user-alice" });
          yield* waitMacrotask;
          expect(backend.entries.has(makeKvsKey("user-alice", "ws-1"))).toBe(true);

          // Signing in as Bob switches users: Alice's IDB cache is purged BEFORE navigating to Posts
          yield* play.type(HtmlLocator.label("Email"), "bob@example.com");
          yield* play.type(HtmlLocator.label("Password"), "secret-password");
          yield* play.click(HtmlLocator.role("button", { name: "Sign in" }));

          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
          expect(backend.entries.has(makeKvsKey("user-alice", "ws-1"))).toBe(false);
          expect(backend.entries.has(makeKvsKey("user-bob", "ws-1"))).toBe(true);
          expect(readSessionHint()?.user.id).toBe("user-bob");

          // External sibling-tab SignedOut via storage event signs Bob out & purges Bob's IDB cache
          const externalPayload = JSON.stringify({
            id: "ext-tab-1",
            senderId: "other-tab",
            event: { _tag: "SignedOut", userId: "user-bob" },
          });
          window.dispatchEvent(
            new StorageEvent("storage", {
              key: "peal:auth:event",
              newValue: externalPayload,
            }),
          );
          // Duplicate delivery with same id is ignored cleanly
          window.dispatchEvent(
            new StorageEvent("storage", {
              key: "peal:auth:event",
              newValue: externalPayload,
            }),
          );

          yield* play
            .expect(HtmlLocator.role("heading", { name: "Sign in to Peal" }))
            .toHaveText("Sign in to Peal");
          expect(backend.entries.has(makeKvsKey("user-bob", "ws-1"))).toBe(false);
          expect(readSessionHint()).toBeNull();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/login" }),
            makeAuthCommandsLayer({ fetchImpl: switchFetch, backend }),
            DefaultTestDomainsAndConnectLayer,
          ]),
        );
      }),
  );

  it.effect(
    "excludes AuthProvider PII from router history state and never leaks prior user's lastWorkspaceSlug on Verified switch",
    () =>
      Effect.gen(function* () {
        resetPurgeBarrierForTests();
        clearSessionHint();

        // 1. Router history snapshot never stores AuthProvider model (SessionUser PII or generation)
        // and reloading a visited entry after revocation verifies cleanly instead of restoring generation: 1
        const history = Router.memoryHistory("/login");
        const loginFetch: typeof fetch = async (input) => {
          const url = requestUrlOf(input);
          if (url.endsWith("/api/auth/sign-in/email")) {
            return new Response(JSON.stringify({ user: sampleUser }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("null", { status: 200 });
        };

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.type(HtmlLocator.label("Email"), "alice@example.com");
          yield* play.type(HtmlLocator.label("Password"), "secret-password");
          yield* play.click(HtmlLocator.role("button", { name: "Sign in" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

          // Push to Inbox so entry 0 (/studio/posts) is snapshotted into router history
          yield* play.press("g");
          yield* play.press("i");
          yield* play.expect(HtmlLocator.role("heading", { name: "Inbox" })).toHaveText("Inbox");
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, history }),
            makeAuthCommandsLayer({ fetchImpl: loginFetch }),
            DefaultTestDomainsAndConnectLayer,
          ]),
        );

        // Move back to entry 0 (/studio/posts) and verify its history.state holds NO PII or password
        history.go(-1);
        const entry0State = JSON.stringify(history.current().state ?? null);
        expect(entry0State).not.toContain("alice@example.com");
        expect(entry0State).not.toContain("secret-password");
        expect(entry0State).not.toContain("user-alice");

        // Reloading entry 0 when session is revoked verifies Unauthenticated, clears hint, and redirects to /login
        const revokedFetch: typeof fetch = async () => new Response("null", { status: 401 });
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Sign in to Peal" }))
            .toHaveText("Sign in to Peal");
          expect(readSessionHint()).toBeNull();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, history }),
            makeAuthCommandsLayer({ fetchImpl: revokedFetch }),
            DefaultTestDomainsAndConnectLayer,
          ]),
        );

        // 2. Background Verified switching from Alice (workspace "secret-org") to Bob
        // must NOT copy Alice's lastWorkspaceSlug into Bob's peal:session-hint
        writeSessionHint({
          user: sampleUser,
          lastWorkspaceSlug: "secret-org",
          savedAt: Date.now(),
        });
        const bobSwitchFetch: typeof fetch = async () =>
          new Response(
            JSON.stringify({
              session: { impersonatedBy: null },
              user: { id: "user-bob", email: "bob@example.com", name: "Bob", image: null },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
          const hint = readSessionHint();
          expect(hint?.user.id).toBe("user-bob");
          expect(hint?.lastWorkspaceSlug).toBe("studio");
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/posts" }),
            makeAuthCommandsLayer({ fetchImpl: bobSwitchFetch }),
            DefaultTestDomainsAndConnectLayer,
          ]),
        );
      }),
  );

  it.effect("keeps mode toggle disabled while LoginScreen submission is in flight", () =>
    Effect.gen(function* () {
      const submitGate = yield* Deferred.make<void>();

      const layer = Layer.merge(
        OfflineAuthCommandsLayer,
        SignInCommand.toLayer(() =>
          Deferred.await(submitGate).pipe(
            Effect.as({ _tag: "Error", message: "Bad password" } as const),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
        yield* play.type(HtmlLocator.label("Email"), "alice@example.com");
        yield* play.type(HtmlLocator.label("Password"), "secret-password");
        yield* play.click(HtmlLocator.role("button", { name: "Sign in" }));

        // Mode toggle button is disabled while request is in flight
        const toggleBtn = HtmlLocator.role("button", { name: "Need an account? Create one" });
        yield* play.expect(toggleBtn).toBeDisabled();

        yield* Deferred.succeed(submitGate, undefined);
        yield* play.expect(HtmlLocator.role("alert")).toHaveText("Bad password");
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/login" }),
          layer,
          DefaultTestDomainsAndConnectLayer,
        ]),
      );
    }),
  );
});
