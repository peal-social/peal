import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Menu } from "effect/ui/kit";
import { Locator, Story } from "effect/ui/testing";
import type { OAuthConsentDetails, OAuthGrantRemote } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  AcceptInvitationCommand,
  DeleteOAuthAppCommand,
  LoadBrowserSessionCommand,
  RevokeOAuthAppCommand,
  RevokeOAuthGrantCommand,
  SubmitOAuthConsentCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SampleWorkspace } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceHydrationSection,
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
    makeAppPersistenceLayer({ userId: "user_1", workspaceId: "ws_a" }),
  );

const signedInSession = (firstWorkspace: SampleWorkspace = wsA) => ({
  billingEnabled: false,
  oauthProviders: null,
  runtimeConfig: null,
  session: {
    authenticated: true as const,
    user: {
      email: "alex@peal.example",
      emailVerified: true,
      id: "user_1",
      name: "Alex",
      twoFactorEnabled: false,
    },
    workspaces: [
      { id: "ws_a", role: "owner" as const },
      { id: "ws_b", role: "owner" as const },
    ],
  },
  sessionError: null,
  sessions: [],
  workspaces: [firstWorkspace, wsB],
});

const openSignedIn = Effect.fn(function* (
  route: AppRoute,
  path: string,
  firstWorkspace?: SampleWorkspace,
) {
  const scene = yield* HtmlScene.make(App, { route }).pipe(Effect.provide(testLayer(path)));
  scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
  scene.resolve(LoadBrowserSessionCommand.make({}), signedInSession(firstWorkspace));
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
        scene.expect(Locator.text("Connect Synthetic Agent")).toExist();
        scene.expect(Locator.text("Unverified name")).toExist();
        scene.expect(Locator.text("client.example")).toExist();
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
        scene.expect(Locator.text("Unverified name", { exact: false })).toBeAbsent();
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

  it.effect("says once why access wasn't allowed, next to the button", () =>
    inBrowser(
      { pathname: "/oauth/consent", search: `?${CONSENT_QUERY}` },
      Effect.gen(function* () {
        const scene = yield* openSignedIn(consentRoute, `/oauth/consent?${CONSENT_QUERY}`);
        scene.subscription(
          consentKey,
          AppMessage.OAuthConsentDetailsLoaded({
            details: details({ workspaceIds: ["ws_a"] }),
            error: null,
          }),
        );
        scene.click(allow);
        scene.resolve(
          SubmitOAuthConsentCommand.make({
            accept: true,
            oauthQuery: CONSENT_QUERY,
            workspaceId: "ws_a",
          }),
          { accepted: false, error: "This request expired.", ok: false, redirected: false },
        );
        scene.expect(Locator.text("This request expired.", { exact: false })).toHaveCount(1);
        scene.expect(HtmlLocator.role("region", { name: "Notifications" })).toBeAbsent();
        scene.expect(allow).toBeDisabled(false);
      }),
    ),
  );

  it.effect("says once why an invitation wasn't accepted, next to the button", () =>
    inBrowser(
      { pathname: "/invite/inv_1" },
      Effect.gen(function* () {
        const scene = yield* openSignedIn(
          AppRoute.Invite({ params: { slug: "inv_1" }, search: { workspace: "ws_c" } }),
          "/invite/inv_1?workspace=ws_c",
        );
        scene.click(HtmlLocator.role("button", { name: "Accept invitation" }));
        scene.resolve(
          AcceptInvitationCommand.make({
            email: "alex@peal.example",
            invitationId: "inv_1",
            userId: "user_1",
            workspaceId: "ws_c",
          }),
          { error: "This invitation expired.", ok: false, status: 409 },
        );
        scene.expect(Locator.text("This invitation expired.", { exact: false })).toHaveCount(1);
        scene.expect(HtmlLocator.role("region", { name: "Notifications" })).toBeAbsent();
      }),
    ),
  );

  it.effect("offers a retry when the session check fails, then shows the request", () =>
    inBrowser(
      { pathname: "/oauth/consent", search: `?${CONSENT_QUERY}` },
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(App, { route: consentRoute }).pipe(
          Effect.provide(testLayer(`/oauth/consent?${CONSENT_QUERY}`)),
        );
        scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
        scene.expect(allow).toBeAbsent();
        scene.resolve(LoadBrowserSessionCommand.make({}), {
          ...signedInSession(),
          session: null,
          sessionError: "Could not reach the Peal API server.",
          workspaces: [],
        });
        scene.expect(Locator.text("Could not reach the Peal API server.")).toExist();
        scene.expect(allow).toBeAbsent();

        scene.click(HtmlLocator.role("button", { name: "Try again" }));
        scene.resolve(LoadBrowserSessionCommand.make({}), signedInSession());
        scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
        scene.subscription(
          consentKey,
          AppMessage.OAuthConsentDetailsLoaded({
            details: details({ workspaceIds: ["ws_a"] }),
            error: null,
          }),
        );
        scene.expect(allow).toBeDisabled(false);
      }),
    ),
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
        // Nothing to press: a request nobody can read can't be allowed.
        scene.expect(allow).toBeAbsent();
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
        scene.resolve(command, { error: "Database unavailable", ok: false, status: 502 });
        scene.expect(revokeB).toExist();

        scene.click(revokeB);
        scene.resolve(command, { data: {}, ok: true });
        scene.expect(revokeB).toBeAbsent();

        // Someone else already ended this one, so there is nothing left to revoke.
        const revokeA = HtmlLocator.role("button", {
          name: "Revoke access for Synthetic Agent, Client A",
        });
        scene.click(revokeA);
        scene.resolve(RevokeOAuthGrantCommand.make({ grantId: "grant_1", workspaceId: "" }), {
          error: "Connected app not found",
          ok: false,
          status: 404,
        });
        scene.expect(revokeA).toBeAbsent();
        scene.expect(Locator.text("Connected app not found", { exact: false })).toBeAbsent();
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
        scene.expect(Locator.text("No app or agent has access to this workspace.")).toExist();
      }),
    ),
  );

  for (const { command, itemId } of [
    { command: RevokeOAuthAppCommand, itemId: "revoke" },
    { command: DeleteOAuthAppCommand, itemId: "delete" },
  ]) {
    it.effect(`drops an app's connections once the app itself is gone (${itemId})`, () =>
      inBrowser(
        { pathname: "/ws_a/settings/oauth-apps" },
        Effect.gen(function* () {
          const scene = yield* openSignedIn(
            AppRoute.SettingsOAuthApps({ params: { workspace: "ws_a" } }),
            "/ws_a/settings/oauth-apps",
            {
              ...wsA,
              oauthApps: [
                {
                  clientId: "cl_own",
                  createdAt: "2026-12-17",
                  id: "oapp_1",
                  name: "Workspace App",
                  redirectUri: "https://client.example/cb",
                  scopes: ["workspace:read"],
                  status: "active",
                },
              ],
            },
          );
          scene.subscription(
            `oauthGrants:${JSON.stringify("ws_a")}`,
            AppMessage.OAuthGrantsLoaded({
              error: null,
              grants: [
                grant({ clientId: "cl_own", clientName: "Workspace App", id: "grant_own" }),
                grant({}),
              ],
              workspaceId: "ws_a",
            }),
          );
          const own = HtmlLocator.role("button", {
            name: "Revoke access for Workspace App, alex@peal.example",
          });
          const pick = () =>
            scene.childEmit(Menu, "oauth-app-menu-oapp_1", {
              _tag: "Picked",
              value: itemId,
            });
          const args = { appId: "oapp_1", workspaceId: "ws_a" };

          pick();
          scene.resolve(command.make(args), { error: "Try again", ok: false, state: null });
          scene.expect(own).toExist();

          pick();
          scene.resolve(command.make(args), { error: null, ok: true, state: null });
          scene.expect(own).toBeAbsent();
          scene
            .expect(
              HtmlLocator.role("button", {
                name: "Revoke access for Synthetic Agent, alex@peal.example",
              }),
            )
            .toExist();
        }),
      ),
    );
  }

  const owner = { email: "alex@peal.example", id: "user_1", name: "Alex", role: "owner" as const };
  const allBut = (failed: WorkspaceHydrationSection) => ({
    failed: [failed],
    loaded: WorkspaceHydrationSection.literals.filter((section) => section !== failed),
  });
  const everythingLoaded = { failed: [], loaded: WorkspaceHydrationSection.literals };
  const [sampleWorkspace] = makeInitialWorkspaceSnapshot().workspaces;
  const notices = [
    {
      absent: "Free plan",
      left: "Your plan didn't load",
      page: "billing",
      retry: true,
      route: AppRoute.SettingsBilling({ params: { workspace: "ws_a" } }),
      shown: "Couldn't load your plan",
      workspace: { ...wsA, members: [owner], sections: allBut("entitlements") },
    },
    {
      absent: "No webhooks yet",
      left: "Webhooks didn't load",
      page: "webhooks",
      retry: true,
      route: AppRoute.SettingsWebhooks({ params: { workspace: "ws_a" } }),
      shown: "Couldn't load webhooks",
      workspace: { ...wsA, members: [owner], sections: allBut("webhooks") },
    },
    {
      absent: "No events yet",
      page: "security",
      retry: false,
      route: AppRoute.SettingsSecurity({ params: { workspace: "ws_a" } }),
      shown: "Only owners can see security settings",
      workspace: {
        ...wsA,
        members: [{ ...owner, role: "editor" as const }],
        sections: allBut("webhooks"),
      },
    },
    {
      absent: "No logs yet",
      page: "logs",
      retry: false,
      route: AppRoute.SettingsLogs({ params: { workspace: "ws_a" } }),
      shown: "Only owners and editors can see logs",
      workspace: {
        ...wsA,
        members: [{ ...owner, role: "approver" as const }],
        sections: allBut("enterprise"),
      },
    },
    {
      absent: "No media yet",
      left: "Media didn't load",
      page: "media",
      retry: true,
      route: AppRoute.Media({ params: { workspace: "ws_a" } }),
      shown: "Couldn't load media",
      workspace: { ...wsA, members: [owner], sections: allBut("media") },
    },
    {
      absent: "No analytics yet",
      left: "Analytics didn't load",
      page: "analytics",
      retry: true,
      route: AppRoute.Analytics({ params: { workspace: "ws_a" } }),
      shown: "Couldn't load analytics",
      workspace: { ...wsA, members: [owner], sections: allBut("analytics") },
    },
    {
      absent: "Create webhook",
      page: "webhooks (as an editor)",
      retry: false,
      route: AppRoute.SettingsWebhooks({ params: { workspace: "ws_a" } }),
      shown: "Only owners can see webhooks",
      workspace: {
        ...wsA,
        members: [{ ...owner, role: "editor" as const }],
        sections: allBut("webhooks"),
      },
    },
    {
      absent: "Register app",
      page: "OAuth",
      retry: false,
      route: AppRoute.SettingsOAuthApps({ params: { workspace: "ws_a" } }),
      shown: "Only owners and editors can see OAuth apps",
      workspace: {
        ...wsA,
        members: [{ ...owner, role: "approver" as const }],
        sections: allBut("enterprise"),
      },
    },
    {
      absent: "Connect an ad account to see its campaigns.",
      page: "ads (with an ad account)",
      retry: false,
      route: AppRoute.Ads({ params: { workspace: "ws_a" } }),
      shown:
        "Peal lists an account's campaigns after its next sync. That can take up to 30 minutes.",
      workspace: {
        ...wsA,
        adAccounts: sampleWorkspace?.adAccounts ?? [],
        members: [owner],
        sections: everythingLoaded,
      },
    },
    {
      absent: "Connect an account to see how its posts do.",
      page: "analytics (with an account)",
      retry: false,
      route: AppRoute.Analytics({ params: { workspace: "ws_a" } }),
      shown: "Results show up here after Peal reads them from your accounts.",
      workspace: {
        ...wsA,
        connections: sampleWorkspace?.connections ?? [],
        members: [owner],
        sections: everythingLoaded,
      },
    },
    {
      absent: "No ad accounts",
      left: "Not loaded",
      page: "overview",
      retry: true,
      route: AppRoute.WorkspaceIndex({ params: { workspace: "ws_a" } }),
      shown: "Couldn't load ads",
      workspace: { ...wsA, members: [owner], sections: allBut("ads") },
    },
  ];
  for (const { absent, left = "", page, retry, route, shown, workspace } of notices) {
    it.effect(`says why the ${page} page has nothing to show, instead of calling it empty`, () => {
      const path = AppRoute.printPath(route);

      return inBrowser(
        { pathname: path },
        Effect.gen(function* () {
          const scene = yield* openSignedIn(route, path, workspace);
          if (page === "overview") {
            scene.resolve(
              AppNavigation.WorkspaceIndex.replace({ params: { workspace: "ws_a" } }),
              "navigated",
            );
          }
          scene.expect(Locator.text(shown)).toExist();
          scene.expect(Locator.text(absent, { exact: false })).toBeAbsent();
          if (retry) {
            // The toast has the message and the only button. The page doesn't repeat them.
            scene.expect(Locator.text(left, { exact: false })).toBeAbsent();
            scene.expect(Locator.text("Not available")).toExist();
            scene.expect(HtmlLocator.role("button", { name: "Try again" })).toHaveCount(1);
            // Closing the toast leaves neither a false empty state nor a dead end.
            scene.click(HtmlLocator.role("button", { name: "Dismiss notification" }));
            scene.expect(Locator.text(shown, { exact: false })).toBeAbsent();
            scene.expect(Locator.text(absent, { exact: false })).toBeAbsent();
            scene.expect(Locator.text(left)).toExist();
            scene.expect(Locator.text("Not available", { exact: false })).toBeAbsent();
            scene.expect(HtmlLocator.role("button", { name: "Try again" })).toExist();
          } else {
            scene.expect(HtmlLocator.role("button", { name: "Try again" })).toBeAbsent();
          }
        }),
      );
    });
  }
});
