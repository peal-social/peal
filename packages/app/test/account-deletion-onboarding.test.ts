import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import { DeleteUserAccountCommand, LoadBrowserSessionCommand } from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import {
  makeAppPersistenceLayer,
  readAnalyticsConsentRecord,
  saveAnalyticsConsentRecord,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { ANALYTICS_NOTICE_VERSION } from "../src/telemetry/AnalyticsConsent.ts";
import type { PostHogSdk } from "../src/telemetry/PostHogClient.ts";
import {
  configurePostHog,
  identifyAppUser,
  resetPostHogOnSignOut,
  startPostHog,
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
        const restore = (
          key: "window" | "location" | "localStorage" | "sessionStorage",
          desc: PropertyDescriptor | undefined,
        ) => {
          if (desc === undefined) {
            const globals: {
              localStorage?: Storage;
              location?: Location;
              sessionStorage?: Storage;
              window?: Window & typeof globalThis;
            } = globalThis;
            delete globals[key];
          } else {
            Object.defineProperty(globalThis, key, desc);
          }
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
    "resets PostHog and clears analytics consent on AccountDeletedRemote so account_deleted is never tied to the deleted user",
    () =>
      withMockLiveBrowserEffect(
        Effect.gen(function* () {
          resetPostHogOnSignOut();
          configurePostHog({ apiKey: "phc_synthetic_account_delete" });

          const calls: string[] = [];
          const identities: string[] = [];
          const capturedEvents: string[] = [];
          const fakeSdk: PostHogSdk = {
            capture: (eventName) => {
              capturedEvents.push(String(eventName));
              return undefined;
            },
            get_session_id: () => "sess_synthetic_delete",
            group: () => undefined,
            identify: (distinctId) => {
              identities.push(distinctId);
            },
            init: () => undefined,
            opt_in_capturing: () => {
              calls.push("opt_in");
            },
            opt_out_capturing: () => {
              calls.push("opt_out");
            },
            reset: () => {
              calls.push("reset");
            },
            startSessionRecording: () => {
              calls.push("start_recording");
            },
            stopSessionRecording: () => {
              calls.push("stop_recording");
            },
          };

          saveAnalyticsConsentRecord({
            choice: "granted",
            decidedAtMs: Date.UTC(2026, 11, 22, 12, 0, 0),
            noticeVersion: ANALYTICS_NOTICE_VERSION,
            userId: "usr_alice_ph",
          });
          assert.isNotNull(readAnalyticsConsentRecord());

          const snapshot = makeInitialWorkspaceSnapshot();
          const ws = snapshot.workspaces[0];
          assert.isDefined(ws);
          const story = yield* Story.make(App, {
            route: AppRoute.AccountSettings(),
          }).pipe(Effect.provide(makeTestAppLayer("/account/settings")));
          story.loaded("persistedWorkspace", snapshot);
          story.resolve(LoadBrowserSessionCommand.make({}), {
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
          story.loaded("persistedWorkspace", snapshot);

          identifyAppUser("usr_alice_ph", {
            email: "alice@peal.example",
            name: "Alice",
          });
          const started = yield* Effect.promise(() => startPostHog(() => Promise.resolve(fakeSdk)));
          assert.isTrue(started);
          assert.deepStrictEqual(identities, ["usr_alice_ph"]);
          identities.length = 0;
          capturedEvents.length = 0;

          story.send(AppMessage.AccountDeletedRemote({ error: null, ok: true }));
          story.resolve(AppNavigation.Login.replace(), "navigated");
          story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          assert.isNull(readAnalyticsConsentRecord());
          assert.deepStrictEqual(calls.slice(-3), ["stop_recording", "opt_out", "reset"]);
          assert.deepStrictEqual(capturedEvents, []);

          // Starting PostHog again later never replays the deleted user's identity.
          const restarted = yield* Effect.promise(() =>
            startPostHog(() => Promise.resolve(fakeSdk)),
          );
          assert.isTrue(restarted);
          assert.deepStrictEqual(identities, []);

          resetPostHogOnSignOut();
          configurePostHog({ apiKey: undefined });
        }),
        "/account/settings",
      ),
  );
});
