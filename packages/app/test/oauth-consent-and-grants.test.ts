import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import type { OAuthConsentDetails, OAuthGrantRemote } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  LoadBrowserSessionCommand,
  RevokeOAuthGrantCommand,
  SubmitOAuthConsentCommand,
} from "../src/app/AppCommands.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceRecord,
  makeEmptyWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const CONSENT_QUERY = "client_id=cl_1&scope=workspace%3Aread+workspace%3Apublish&sig=synthetic";
const wsA = makeEmptyWorkspaceRecord({ id: "ws_a", name: "Client A", slug: "ws_a" });
const wsB = makeEmptyWorkspaceRecord({ id: "ws_b", name: "Client B", slug: "ws_b" });

/** Runs the app as a signed-in browser session at one address. */
const inBrowser = <A, E, R>(
  location: { readonly pathname: string; readonly search?: string },
  run: Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
          location: {
            assign: () => undefined,
            origin: "https://app.peal.example",
            protocol: "https:",
            search: "",
            ...location,
          },
        },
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

const openSignedIn = Effect.fn(function* (route: AppRoute, path: string) {
  const scene = yield* HtmlScene.make(App, { route }).pipe(Effect.provide(testLayer(path)));
  scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
  scene.resolve(LoadBrowserSessionCommand.make({}), {
    billingEnabled: false,
    oauthProviders: null,
    runtimeConfig: null,
    session: {
      authenticated: true,
      user: {
        email: "alex@peal.example",
        emailVerified: true,
        id: "user_1",
        name: "Alex",
        twoFactorEnabled: false,
      },
      workspaces: [
        { id: "ws_a", role: "owner" },
        { id: "ws_b", role: "owner" },
      ],
    },
    sessionError: null,
    sessions: [],
    workspaces: [wsA, wsB],
  });
  scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

  return scene;
});

const details = (overrides: Partial<OAuthConsentDetails> = {}): OAuthConsentDetails => ({
  clientName: "Synthetic Agent",
  redirectHost: "client.example",
  scopes: ["workspace:read", "workspace:publish"],
  selfRegistered: true,
  workspaceIds: ["ws_a", "ws_b"],
  ...overrides,
});

const consentRoute = AppRoute.OAuthConsent({
  search: { client_id: "cl_1", scope: "workspace:read workspace:publish" },
});
const consentKey = `oauthConsentDetails:${JSON.stringify(CONSENT_QUERY)}`;
const allow = HtmlLocator.role("button", { name: "Allow access" });

const grant = (overrides: Partial<OAuthGrantRemote>): OAuthGrantRemote => ({
  clientId: "cl_1",
  clientName: "Synthetic Agent",
  createdAtIso: "2026-12-17T00:00:00.000Z",
  id: "grant_1",
  memberEmail: "alex@peal.example",
  scopes: ["workspace:read"],
  selfRegistered: true,
  workspaceId: "ws_a",
  ...overrides,
});

describe("OAuth consent page", () => {
  it.effect("shows who asks and sends the workspace the person picked", () =>
    inBrowser(
      { pathname: "/oauth/consent", search: `?${CONSENT_QUERY}` },
      Effect.gen(function* () {
        const scene = yield* openSignedIn(consentRoute, `/oauth/consent?${CONSENT_QUERY}`);
        scene.expect(allow).toBeDisabled();

        scene.subscription(
          consentKey,
          AppMessage.OAuthConsentDetailsLoaded({ details: details(), error: null }),
        );
        scene.expect(Locator.text("Synthetic Agent")).toExist();
        scene.expect(Locator.text("Unverified name")).toExist();
        scene.expect(Locator.text("client.example")).toExist();
        scene.expect(Locator.text("Peal hasn't verified this app")).toExist();
        scene
          .expect(Locator.text("Schedule posts, which go out on your connected accounts"))
          .toExist();

        // Several workspaces: nothing is picked for the person.
        scene.expect(allow).toBeDisabled();
        scene.change(HtmlLocator.label("Workspace"), "ws_b");
        scene.click(allow);
        scene.resolve(
          SubmitOAuthConsentCommand.make({
            accept: true,
            oauthQuery: CONSENT_QUERY,
            workspaceId: "ws_b",
          }),
          { accepted: true, error: null, ok: true, redirected: true },
        );
      }),
    ),
  );

  it.effect("picks the only workspace, and drops the warning for a workspace's own app", () =>
    inBrowser(
      { pathname: "/oauth/consent", search: `?${CONSENT_QUERY}` },
      Effect.gen(function* () {
        const scene = yield* openSignedIn(consentRoute, `/oauth/consent?${CONSENT_QUERY}`);
        scene.subscription(
          consentKey,
          AppMessage.OAuthConsentDetailsLoaded({
            details: details({
              redirectHost: "127.0.0.1:33418",
              selfRegistered: false,
              workspaceIds: ["ws_a"],
            }),
            error: null,
          }),
        );
        scene.expect(HtmlLocator.label("Workspace")).toHaveValue("ws_a");
        scene.expect(allow).toBeDisabled(false);
        scene.expect(Locator.text("An app on this computer (127.0.0.1:33418)")).toExist();
        scene.expect(Locator.text("Unverified name")).toBeAbsent();
        scene.expect(Locator.text("Peal hasn't verified this app")).toBeAbsent();
      }),
    ),
  );

  it.effect("never submits an approval without a workspace", () =>
    Effect.gen(function* () {
      const story = yield* Story.make(App, { route: consentRoute }).pipe(
        Effect.provide(testLayer(`/oauth/consent?${CONSENT_QUERY}`)),
      );
      story.loaded("persistedWorkspace", story.model.snapshot);
      story.send(AppMessage.SubmittedOAuthConsent({ accept: true }));
      assert.equal(story.model.authError, "Choose the workspace this app can use.");
      assert.isFalse(story.model.authSubmitting);
    }),
  );

  it.effect("keeps access blocked when the request can't be described", () =>
    inBrowser(
      { pathname: "/oauth/consent", search: `?${CONSENT_QUERY}` },
      Effect.gen(function* () {
        const scene = yield* openSignedIn(consentRoute, `/oauth/consent?${CONSENT_QUERY}`);
        scene.subscription(
          consentKey,
          AppMessage.OAuthConsentDetailsLoaded({
            details: null,
            error: "This authorization link is no longer valid. Start again from the app.",
          }),
        );
        scene
          .expect(
            Locator.text("This authorization link is no longer valid. Start again from the app."),
          )
          .toExist();
        scene.expect(allow).toBeDisabled();
      }),
    ),
  );
});

describe("Connected apps in settings", () => {
  it.effect("lists a person's own grants with their workspace and removes a revoked one", () =>
    inBrowser(
      { pathname: "/account/settings/security" },
      Effect.gen(function* () {
        const scene = yield* openSignedIn(
          AppRoute.AccountSettingsSecurity(),
          "/account/settings/security",
        );
        scene.subscription(
          `oauthGrants:${JSON.stringify("")}`,
          AppMessage.OAuthGrantsLoaded({
            error: null,
            grants: [grant({}), grant({ id: "grant_2", workspaceId: "ws_b" })],
            workspaceId: "",
          }),
        );
        const revokeB = HtmlLocator.role("button", {
          name: "Revoke access for Synthetic Agent, Client B",
        });
        scene.click(revokeB);
        const command = RevokeOAuthGrantCommand.make({ grantId: "grant_2", workspaceId: "" });
        scene.resolve(command, { error: "Connected app not found", ok: false, status: 404 });
        scene.expect(revokeB).toExist();

        scene.click(revokeB);
        scene.resolve(command, { data: {}, ok: true });
        scene.expect(revokeB).toBeAbsent();
        scene
          .expect(
            HtmlLocator.role("button", { name: "Revoke access for Synthetic Agent, Client A" }),
          )
          .toExist();
      }),
    ),
  );

  it.effect("lists the agents acting in the workspace by member on the OAuth page", () =>
    inBrowser(
      { pathname: "/ws_a/settings/oauth-apps" },
      Effect.gen(function* () {
        const route = AppRoute.SettingsOAuthApps({ params: { workspace: "ws_a" } });
        const scene = yield* openSignedIn(route, "/ws_a/settings/oauth-apps");
        const key = `oauthGrants:${JSON.stringify("ws_a")}`;
        // An answer for another page or workspace is ignored.
        scene.subscription(
          key,
          AppMessage.OAuthGrantsLoaded({ error: null, grants: [], workspaceId: "ws_b" }),
        );
        scene.expect(Locator.text("Loading connected apps…")).toExist();

        scene.subscription(
          key,
          AppMessage.OAuthGrantsLoaded({
            error: null,
            grants: [grant({ memberEmail: "sam@peal.example" })],
            workspaceId: "ws_a",
          }),
        );
        scene.click(
          HtmlLocator.role("button", {
            name: "Revoke access for Synthetic Agent, sam@peal.example",
          }),
        );
        scene.resolve(RevokeOAuthGrantCommand.make({ grantId: "grant_1", workspaceId: "ws_a" }), {
          data: {},
          ok: true,
        });
        scene.expect(Locator.text("No app or agent is connected to this workspace.")).toExist();
      }),
    ),
  );
});
