import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { App } from "../src/App.ts";
import { makeAuthCommandsLayer } from "../src/auth/commands.ts";
import {
  clearSessionHint,
  fetchCurrentSessionEffect,
  handleDomainRefusalEffect,
  readSessionHint,
  signOutEffect,
  writeSessionHint,
  type SessionUser,
} from "../src/auth/session.ts";
import { AppRoute } from "../src/routes.ts";
import {
  DEFAULT_MAX_AGE_MS,
  makeIdbKeyValueStore,
  makeMemoryIdbBackend,
  resetPurgeBarrierForTests,
  workspaceCachePrefix,
} from "../src/sync/idb-kvs.ts";

const sampleUser: SessionUser = {
  id: "user-alice",
  email: "alice@example.com",
  name: "Alice Martin",
  image: null,
  impersonatedBy: null,
};

const makeKvsKey = (userId: string, workspaceId: string, query = "publishing/List") =>
  JSON.stringify([workspaceCachePrefix(userId, workspaceId), query, "{}"]);

const requestUrlOf = (input: Parameters<typeof fetch>[0]): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

describe("peal-web render-first auth, session hints, refusal cleanup, and LoginScreen", () => {
  it("reads, expires (> 7d), and clears corrupt peal:session-hint cleanly", () => {
    clearSessionHint();
    expect(readSessionHint()).toBeNull();

    const now = 1_750_000_000_000;
    writeSessionHint({ user: sampleUser, lastWorkspaceSlug: "studio", savedAt: now });
    expect(readSessionHint(now + 1000)).toEqual({
      user: sampleUser,
      lastWorkspaceSlug: "studio",
      savedAt: now,
    });

    // Expired hint returns null and clears localStorage
    expect(readSessionHint(now + DEFAULT_MAX_AGE_MS + 1)).toBeNull();
    expect(readSessionHint(now + 1000)).toBeNull();

    // Corrupt JSON returns null and self-heals
    window.localStorage.setItem("peal:session-hint", "{corrupt");
    expect(readSessionHint()).toBeNull();
    expect(window.localStorage.getItem("peal:session-hint")).toBeNull();
  });

  it.effect(
    "distinguishes Authenticated, Unauthenticated, and Offline without false sign-outs",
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

        const unauthFetch: typeof fetch = async () => new Response("null", { status: 200 });
        expect(yield* fetchCurrentSessionEffect({ fetchImpl: unauthFetch })).toEqual({
          _tag: "Unauthenticated",
        });

        const forbiddenFetch: typeof fetch = async () => new Response("", { status: 401 });
        expect(yield* fetchCurrentSessionEffect({ fetchImpl: forbiddenFetch })).toEqual({
          _tag: "Unauthenticated",
        });

        const serverDownFetch: typeof fetch = async () => new Response("", { status: 503 });
        expect(yield* fetchCurrentSessionEffect({ fetchImpl: serverDownFetch })).toEqual({
          _tag: "Offline",
        });

        const networkErrorFetch: typeof fetch = async () => {
          throw new Error("ECONNRESET");
        };
        expect(yield* fetchCurrentSessionEffect({ fetchImpl: networkErrorFetch })).toEqual({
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

        // signOutEffect purges remaining user entries, arms write barrier, clears hint, and posts sign-out
        const calledPaths: Array<string> = [];
        const mockFetch: typeof fetch = async (input) => {
          calledPaths.push(requestUrlOf(input));
          return new Response("{}", { status: 200 });
        };

        yield* signOutEffect({ userId: "user-alice", backend, fetchImpl: mockFetch });

        expect(backend.entries.has(makeKvsKey("user-alice", "ws-2"))).toBe(false);
        expect(backend.entries.has(makeKvsKey("user-bob", "ws-1"))).toBe(true);
        expect(readSessionHint()).toBeNull();
        expect(calledPaths).toEqual(["/api/auth/sign-out"]);

        // Late flush from pre-sign-out store cannot resurrect purged data
        yield* staleStore.set(makeKvsKey("user-alice", "ws-2"), "zombie");
        expect(backend.entries.has(makeKvsKey("user-alice", "ws-2"))).toBe(false);
      }),
  );

  it.effect(
    "completes end-to-end LoginScreen sign-in, shows Sign out in DesktopRail, and purges IDB before returning to /login",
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

        // 4. Fill credentials and submit -> signs in, writes session hint, navigates to /studio/posts
        yield* play.type(HtmlLocator.label("Email"), "alice@example.com");
        yield* play.type(HtmlLocator.label("Password"), "secret-password");
        yield* play.click(HtmlLocator.role("button", { name: "Sign in" }));

        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
        expect(readSessionHint()?.user.id).toBe("user-alice");

        // 5. DesktopRail Workspace menu exposes "Sign out" -> purges IDB, clears hint, returns to /login
        yield* play.click(HtmlLocator.role("button", { name: "Workspace menu" }));
        yield* play.click(HtmlLocator.role("menuitem", { name: "Sign out" }));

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
        ]),
      );
    },
  );

  it.effect(
    "clears stale session hint and purges cached user data when background verification returns Unauthenticated",
    () => {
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

      return Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

        // Background VerifySession resolved Unauthenticated -> hint cleared, IDB purged, Sign out hidden
        expect(readSessionHint()).toBeNull();
        expect(backend.entries.has(makeKvsKey("user-alice", "ws-1"))).toBe(false);

        yield* play.click(HtmlLocator.role("button", { name: "Workspace menu" }));
        yield* play.expect(HtmlLocator.role("menuitem", { name: "Sign out" })).toHaveCount(0);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
          makeAuthCommandsLayer({ fetchImpl: unauthFetch, backend }),
        ]),
      );
    },
  );
});
