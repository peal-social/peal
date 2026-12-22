import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import { DeleteUserAccountCommand, LoadBrowserSessionCommand } from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import {
  identifyAppUser,
  pendingPostHogActionsSnapshot,
  resetPostHogOnSignOut,
} from "../src/telemetry/PostHogClient.ts";

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_test", "ws_northstar"),
  );

const makeMemoryStorage = (backing: Map<string, string>): Storage => ({
  clear: () => backing.clear(),
  getItem: (key) => backing.get(key) ?? null,
  key: (index) => [...backing.keys()][index] ?? null,
  get length() {
    return backing.size;
  },
  removeItem: (key) => {
    backing.delete(key);
  },
  setItem: (key, value) => {
    backing.set(key, value);
  },
});

const withMockLiveBrowserEffect = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  pathname = "/onboarding/welcome",
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const localStorage = makeMemoryStorage(new Map<string, string>());
      const sessionStorage = makeMemoryStorage(new Map<string, string>());

      const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
      const origLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
      const origLocal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
      const origSession = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

      const mockLocation = {
        assign: () => undefined,
        href: `https://app.peal.example${pathname}`,
        origin: "https://app.peal.example",
        pathname,
        protocol: "https:",
        search: "",
      };

      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: { localStorage, location: mockLocation, sessionStorage },
        writable: true,
      });
      Object.defineProperty(globalThis, "location", {
        configurable: true,
        value: mockLocation,
        writable: true,
      });
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: localStorage,
        writable: true,
      });
      Object.defineProperty(globalThis, "sessionStorage", {
        configurable: true,
        value: sessionStorage,
        writable: true,
      });

      return { origLocal, origLocation, origSession, origWindow };
    }),
    () => effect,
    ({ origLocal, origLocation, origSession, origWindow }) =>
      Effect.sync(() => {
        const restore = (key: string, desc: PropertyDescriptor | undefined) => {
          Object.defineProperty(
            globalThis,
            key,
            desc ?? {
              configurable: true,
              value: undefined,
              writable: true,
            },
          );
        };
        restore("window", origWindow);
        restore("location", origLocation);
        restore("localStorage", origLocal);
        restore("sessionStorage", origSession);
      }),
  );

describe("Account deletion on zero-workspace onboarding and PostHog reset ordering", () => {
  it.effect(
    "shows Delete account on /onboarding/welcome only for live users with zero workspaces and submits DeleteUserAccountCommand",
    () =>
      withMockLiveBrowserEffect(
        Effect.gen(function* () {
          const scene = yield* HtmlScene.make(App, {
            route: AppRoute.OnboardingWelcome(),
          }).pipe(Effect.provide(makeTestAppLayer("/onboarding/welcome")));
          scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          scene.resolve(LoadBrowserSessionCommand.make({}), {
            billingEnabled: true,
            oauthProviders: null,
            runtimeConfig: null,
            session: {
              authenticated: true,
              user: {
                email: "solo@peal.example",
                id: "usr_zero_ws",
                name: "Solo User",
                twoFactorEnabled: false,
              },
              workspaces: [],
            },
            sessionError: null,
            sessions: [],
            workspaces: [],
          });

          const deleteAccountBtn = HtmlLocator.role("button", { name: "Delete account" });
          scene.expect(deleteAccountBtn).toExist();
          scene.click(deleteAccountBtn);

          scene
            .expect(
              Locator.text(
                "Permanently removes your profile, sign-in methods and sessions. If you are the only owner of a workspace, delete that workspace or make another member an owner first.",
              ),
            )
            .toExist();

          scene.type(HtmlLocator.label('Type "delete my account" to confirm'), "delete my account");
          scene.type(
            HtmlLocator.label("Current password (required for password-based accounts)"),
            "SyntheticPass!2026",
          );
          scene.click(HtmlLocator.role("button", { name: "Delete" }));

          scene.resolve(DeleteUserAccountCommand.make({ password: "SyntheticPass!2026" }), {
            data: { message: "User deleted", success: true },
            ok: true,
          });
          scene.resolve(AppNavigation.Login.replace(), "navigated");
          scene.expect(Locator.text("Account deleted")).toExist();

          // When the live user has one or more workspaces, the onboarding Delete account button is absent.
          const withWorkspaceScene = yield* HtmlScene.make(App, {
            route: AppRoute.OnboardingWelcome(),
          }).pipe(Effect.provide(makeTestAppLayer("/onboarding/welcome")));
          const initialSnapshot = makeInitialWorkspaceSnapshot();
          const ws = initialSnapshot.workspaces[0];
          assert.isDefined(ws);
          withWorkspaceScene.loaded("persistedWorkspace", initialSnapshot);
          withWorkspaceScene.resolve(LoadBrowserSessionCommand.make({}), {
            billingEnabled: true,
            oauthProviders: null,
            runtimeConfig: null,
            session: {
              authenticated: true,
              user: {
                email: "owner@peal.example",
                id: "usr_with_ws",
                name: "Workspace Owner",
                twoFactorEnabled: false,
              },
              workspaces: [{ id: ws.id, role: "owner" }],
            },
            sessionError: null,
            sessions: [],
            workspaces: [{ ...ws, sampleDataActive: false }],
          });
          withWorkspaceScene.loaded("persistedWorkspace", initialSnapshot);

          withWorkspaceScene
            .expect(HtmlLocator.role("button", { name: "Delete account" }))
            .toBeAbsent();
        }).pipe(Effect.scoped),
      ),
  );

  it.effect(
    "resets PostHog identity before capturing account_deleted so AccountDeletedRemote leaves only the anonymous capture",
    () =>
      withMockLiveBrowserEffect(
        Effect.gen(function* () {
          resetPostHogOnSignOut();

          const snapshot = makeInitialWorkspaceSnapshot();
          const ws = snapshot.workspaces[0];
          assert.isDefined(ws);
          const s = yield* Story.make(App, {
            route: AppRoute.AccountSettings(),
          }).pipe(Effect.provide(makeTestAppLayer("/account/settings")));
          s.loaded("persistedWorkspace", snapshot);
          s.resolve(LoadBrowserSessionCommand.make({}), {
            billingEnabled: true,
            oauthProviders: null,
            runtimeConfig: null,
            session: {
              authenticated: true,
              user: {
                email: "alice@peal.example",
                id: "usr_alice_ph",
                name: "Alice",
                twoFactorEnabled: false,
              },
              workspaces: [{ id: ws.id, role: "owner" }],
            },
            sessionError: null,
            sessions: [],
            workspaces: [{ ...ws, sampleDataActive: false }],
          });
          s.loaded("persistedWorkspace", snapshot);

          identifyAppUser("usr_alice_ph", {
            email: "alice@peal.example",
            name: "Alice",
          });
          assert.isTrue(
            pendingPostHogActionsSnapshot().some((action) => action._tag === "identify"),
          );

          s.send(AppMessage.AccountDeletedRemote({ error: null, ok: true }));
          s.resolve(AppNavigation.Login.replace(), "navigated");
          s.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          const pending = pendingPostHogActionsSnapshot();
          assert.equal(pending.length, 1);
          assert.deepStrictEqual(pending[0], {
            _tag: "capture",
            event: "account_deleted",
          });
          assert.isFalse(pending.some((action) => action._tag === "identify"));

          resetPostHogOnSignOut();
        }),
        "/account/settings",
      ),
  );
});
