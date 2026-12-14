import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { AccountNotFound } from "peal-domain-social-accounts/Account/AccountNotFound.rejection";
import type { DetailsState } from "peal-domain-social-accounts/Account/Details.view";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { App } from "../src/App.ts";
import {
  makeAuthCommandsLayer,
  OfflineAuthCommandsLayer,
  VerifySessionCommand,
} from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeConnectCommandsLayer,
  makeMemoryPendingOAuthStorage,
  OfflineConnectCommandsLayer,
} from "../src/sync/connect.ts";
import {
  makeMemoryIdbBackend,
  resetPurgeBarrierForTests,
  workspaceCachePrefix,
  type IdbBackend,
} from "../src/sync/idb-kvs.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const testUser = {
  id: "user-channels-test",
  email: "ops@example.com",
  name: "Sam Ops",
  image: null,
  impersonatedBy: null,
} as const;

const wsId = Schema.decodeSync(WorkspaceId)("ws-north");
const wsTwoId = Schema.decodeSync(WorkspaceId)("ws-south");

const northWorkspace: Belonging = {
  workspaceId: wsId,
  name: "North Studio",
  slug: Schema.decodeSync(Slug)("north-studio"),
  role: "owner",
  twoStepRequired: false,
};

const southWorkspace: Belonging = {
  workspaceId: wsTwoId,
  name: "South Brand",
  slug: Schema.decodeSync(Slug)("south-brand"),
  role: "owner",
  twoStepRequired: false,
};

const accBsky = Schema.decodeSync(SocialAccountId)("acc-bsky");
const accIg = Schema.decodeSync(SocialAccountId)("acc-ig");
const accDiscord = Schema.decodeSync(SocialAccountId)("acc-discord");

const makeSignedInAuth = (backend?: IdbBackend) =>
  Layer.merge(
    backend === undefined ? OfflineAuthCommandsLayer : makeAuthCommandsLayer({ backend }),
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({ _tag: "Authenticated" as const, user: testUser }),
    ),
  );

const defaultCapabilities = {
  posts: true,
  threads: true,
  maxMedia: 4,
  unpublish: true,
  edit: false,
  reply: true,
  postCounts: true,
  accountCounts: true,
  comments: true,
} as const;

const sampleConnectPlatforms = [
  {
    platform: "instagram",
    signIn: "page",
    server: false,
    logins: ["instagramLogin", "facebookLogin"],
    capabilities: defaultCapabilities,
  },
  {
    platform: "mastodon",
    signIn: "page",
    server: true,
    logins: [],
    capabilities: defaultCapabilities,
  },
  {
    platform: "bluesky",
    signIn: "secret",
    server: false,
    logins: [],
    capabilities: defaultCapabilities,
  },
  {
    platform: "discord",
    signIn: "secret",
    server: false,
    logins: [],
    capabilities: defaultCapabilities,
  },
] as const;

const requestUrlOf = (input: Parameters<typeof fetch>[0]): string => {
  if (Schema.is(Schema.String)(input)) return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

const isSecretConnectBody = Schema.is(
  Schema.Struct({
    workspaceId: Schema.String,
    identifier: Schema.String,
    secret: Schema.String,
  }),
);
const isSecretReconnectBody = Schema.is(
  Schema.Struct({
    workspaceId: Schema.String,
    socialAccountId: Schema.String,
    secret: Schema.String,
  }),
);
const isCallbackErrorBody = Schema.is(Schema.Struct({ error: Schema.String }));

describe("peal-web live ChannelsScreen and ConnectCallbackScreen", () => {
  it.effect(
    "renders live SocialAccountsUI.Roster, filters/groups/boards channels, inspects Details (including AccountNotFound), renames, optimistically disables/rolls back, and two-step disconnects",
    () =>
      Effect.gen(function* () {
        const accPending = Schema.decodeSync(SocialAccountId)("acc-pending");
        const roster = new Map<string, RosterEntry>([
          [
            accBsky,
            {
              platform: "bluesky",
              login: null,
              handle: "northstudio.bsky.social",
              displayName: "North Studio Bluesky",
              avatarUrl: null,
              label: "Bluesky Main",
              status: "active",
              reconnectNeeded: false,
              tokenExpiresAt: null,
              tokenRenews: true,
              connectedAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
            },
          ],
          [
            accIg,
            {
              platform: "instagram",
              login: "instagramLogin",
              handle: "northstudio",
              displayName: "North Studio IG",
              avatarUrl: null,
              label: null,
              status: "reconnectNeeded",
              reconnectNeeded: true,
              tokenExpiresAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
              tokenRenews: false,
              connectedAt: DateTime.makeUnsafe("2026-11-20T10:00:00Z"),
            },
          ],
          [
            accDiscord,
            {
              platform: "discord",
              login: null,
              handle: "#announcements",
              displayName: "Discord Announcements",
              avatarUrl: null,
              label: "Community Webhook",
              status: "disabled",
              reconnectNeeded: false,
              tokenExpiresAt: null,
              tokenRenews: true,
              connectedAt: DateTime.makeUnsafe("2026-11-10T10:00:00Z"),
            },
          ],
          [
            accPending,
            {
              platform: "x",
              login: null,
              handle: "northstudio_x",
              displayName: "Pending X Account",
              avatarUrl: null,
              label: null,
              status: "pending",
              reconnectNeeded: false,
              tokenExpiresAt: null,
              tokenRenews: false,
              connectedAt: null,
            },
          ],
        ]);

        const detailsMap = new Map<string, DetailsState>([
          [
            accBsky,
            {
              _tag: "Present",
              workspaceId: wsId,
              platform: "bluesky",
              login: null,
              handle: "northstudio.bsky.social",
              displayName: "North Studio Bluesky",
              avatarUrl: null,
              label: "Bluesky Main",
              status: "active",
              reconnectNeeded: false,
              reconnectReason: null,
              scopes: ["posts:write", "media:upload"],
              tokenExpiresAt: null,
              tokenRenews: true,
              connectedAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
            },
          ],
          [
            accIg,
            {
              _tag: "Present",
              workspaceId: wsId,
              platform: "instagram",
              login: "instagramLogin",
              handle: "northstudio",
              displayName: "North Studio IG",
              avatarUrl: null,
              label: null,
              status: "reconnectNeeded",
              reconnectNeeded: true,
              reconnectReason: "tokenExpired",
              scopes: ["instagram_basic", "instagram_content_publish"],
              tokenExpiresAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
              tokenRenews: false,
              connectedAt: DateTime.makeUnsafe("2026-11-20T10:00:00Z"),
            },
          ],
          [
            accPending,
            {
              _tag: "Present",
              workspaceId: wsId,
              platform: "x",
              login: null,
              handle: "northstudio_x",
              displayName: "Pending X Account",
              avatarUrl: null,
              label: null,
              status: "pending",
              reconnectNeeded: false,
              reconnectReason: null,
              scopes: [],
              tokenExpiresAt: null,
              tokenRenews: false,
              connectedAt: null,
            },
          ],
        ]);

        const disableGate = yield* Deferred.make<void>();
        const tabDisableGate = yield* Deferred.make<void>();
        let disableCalls = 0;
        const renamedLabels: Array<string | null> = [];
        let disconnectedCount = 0;

        const domainsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
            BySlug: () => Effect.succeed(northWorkspace),
          },
          socialAccountsClient: {
            Roster: {
              snapshot: () =>
                Effect.succeed({ state: { accounts: Object.fromEntries(roster) }, cursor: 1 }),
              watch: () => Stream.never,
            },
            Details: {
              snapshot: (key: string) => {
                if (key === accDiscord) {
                  return Effect.fail(AccountNotFound.make({ accountId: accDiscord }));
                }
                const entry = detailsMap.get(key);
                return entry === undefined
                  ? Effect.fail(AccountNotFound.make({ accountId: SocialAccountId.make(key) }))
                  : Effect.succeed({ state: entry, cursor: 1 });
              },
              watch: () => Stream.never,
            },
            RenameAccount: (input: {
              readonly accountId: SocialAccountId;
              readonly label: string | null;
            }) => {
              renamedLabels.push(input.label);
              const existing = roster.get(input.accountId);
              if (existing !== undefined) {
                roster.set(input.accountId, { ...existing, label: input.label });
              }
              const detail = detailsMap.get(input.accountId);
              if (detail?._tag === "Present") {
                detailsMap.set(input.accountId, { ...detail, label: input.label });
              }
              return Effect.succeed({
                commandId: `cmd-rename-${renamedLabels.length}`,
                reply: { label: input.label },
                receipt: { stream: `Account/${input.accountId}`, version: 2 },
                commits: [{ stream: `Account/${input.accountId}`, version: 2 }],
              });
            },
            DisableAccount: () => {
              disableCalls += 1;
              const gate = disableCalls === 1 ? disableGate : tabDisableGate;
              return Deferred.await(gate).pipe(
                Effect.flatMap(() =>
                  Effect.fail(new MissingPermission({ permission: "social-accounts:connect" })),
                ),
              );
            },
            DisconnectAccount: (input: { readonly accountId: SocialAccountId }) => {
              disconnectedCount += 1;
              roster.delete(input.accountId);
              detailsMap.delete(input.accountId);
              return Effect.succeed({
                commandId: `cmd-disconnect-${disconnectedCount}`,
                reply: {},
                receipt: { stream: `Account/${input.accountId}`, version: 3 },
                commits: [{ stream: `Account/${input.accountId}`, version: 3 }],
              });
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // 1. Renders all 3 channels with WCAG 1.4.1 non-color badges on reconnectNeeded & disabled rows
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Connections" }))
            .toHaveText("Connections");
          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("button", { name: /North Studio IG/u }),
                Locator.text("Needs reconnect"),
              ),
            )
            .toHaveCount(1);
          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("button", { name: /Community Webhook/u }),
                Locator.text("Disabled"),
              ),
            )
            .toHaveCount(1);

          // 2. Tabs filter live list (Needs reconnect shows IG only, All restores all)
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("main"),
              HtmlLocator.role("button", { name: "Needs reconnect" }),
            ),
          );
          yield* play.expect(HtmlLocator.role("button", { name: /Bluesky Main/u })).toHaveCount(0);
          yield* play
            .expect(HtmlLocator.role("button", { name: /North Studio IG/u }))
            .toHaveCount(1);
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("main"),
              HtmlLocator.role("button", { name: "All platforms" }),
            ),
          );

          // 3. Inspecting Discord (Details rejects with real AccountNotFound) shows disconnected message
          yield* play.click(HtmlLocator.role("button", { name: /Community Webhook/u }));
          yield* play.expect(Locator.text("This channel is no longer connected.")).toHaveCount(1);

          // 3b. Inspecting a Pending channel hides member mutations (Rename, Reconnect, Disconnect)
          yield* play.click(HtmlLocator.role("button", { name: /Pending X Account/u }));
          yield* play.expect(HtmlLocator.role("button", { name: "Save label" })).toHaveCount(0);
          yield* play.expect(HtmlLocator.role("button", { name: "Reconnect" })).toHaveCount(0);
          yield* play.expect(HtmlLocator.role("button", { name: "Disconnect" })).toHaveCount(0);

          // 4. Inspecting Bluesky shows live Details scopes, supports inline RenameAccount, optimistic Disable rollback, and two-step Disconnect
          yield* play.click(HtmlLocator.role("button", { name: /Bluesky Main/u }));
          yield* play.expect(Locator.text("posts:write")).toHaveCount(1);

          // Invalid >60-char label displays scoped alert with ARIA binding without firing RenameAccount
          yield* play.type(HtmlLocator.label("Workspace label"), "x".repeat(65));
          yield* play.click(HtmlLocator.role("button", { name: "Save label" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Label must be 1–60 characters on a single line.");
          yield* play.expect(HtmlLocator.label("Workspace label")).toHaveAttributes({
            "aria-invalid": "true",
            "aria-describedby": "channel-label-error",
          });
          expect(renamedLabels.length).toBe(0);

          // Valid rename updates optimistically & persists, and Clear resets to null
          yield* play.type(HtmlLocator.label("Workspace label"), "Bluesky Studio");
          yield* play.click(HtmlLocator.role("button", { name: "Save label" }));
          expect(renamedLabels).toEqual(["Bluesky Studio"]);
          yield* play
            .expect(HtmlLocator.role("button", { name: /Bluesky Studio/u }))
            .toHaveCount(1);
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("complementary"),
              HtmlLocator.role("button", { name: "Clear" }),
            ),
          );
          expect(renamedLabels).toEqual(["Bluesky Studio", null]);
          yield* play.type(HtmlLocator.label("Workspace label"), "Bluesky Studio");
          yield* play.click(HtmlLocator.role("button", { name: "Save label" }));
          expect(renamedLabels).toEqual(["Bluesky Studio", null, "Bluesky Studio"]);

          // Optimistic Disable flips button to Enable immediately, then MissingPermission rolls back with visible alert
          yield* play.click(HtmlLocator.role("button", { name: "Disable" }));
          yield* play.expect(HtmlLocator.role("button", { name: "Enable" })).toHaveCount(1);
          yield* Deferred.succeed(disableGate, undefined);
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("You don't have permission to manage channels in this workspace.");
          yield* play.expect(HtmlLocator.role("button", { name: "Disable" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Dismiss error" }));

          // Optimistic Disable on the filtered "Active" tab unmounts the inspector mid-flight;
          // parent-owned mutation still completes the RPC and rolls back cleanly on failure
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("main"),
              HtmlLocator.role("button", { name: "Active" }),
            ),
          );
          yield* play.click(HtmlLocator.role("button", { name: /Bluesky Studio/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Disable" }));
          yield* play
            .expect(HtmlLocator.role("button", { name: /Bluesky Studio/u }))
            .toHaveCount(0);
          yield* Deferred.succeed(tabDisableGate, undefined);
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("You don't have permission to manage channels in this workspace.");
          yield* play
            .expect(HtmlLocator.role("button", { name: /Bluesky Studio/u }))
            .toHaveCount(1);
          expect(disableCalls).toBe(2);
          yield* play.click(HtmlLocator.role("button", { name: "Dismiss error" }));
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("main"),
              HtmlLocator.role("button", { name: "All platforms" }),
            ),
          );

          // Two-step Disconnect removes channel and closes inspector without interrupting RPC
          yield* play.click(HtmlLocator.role("button", { name: /Bluesky Studio/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Disconnect" }));
          yield* play
            .expect(HtmlLocator.role("button", { name: "Confirm disconnect" }))
            .toHaveCount(1);
          expect(disconnectedCount).toBe(0);
          yield* play.click(HtmlLocator.role("button", { name: "Confirm disconnect" }));
          expect(disconnectedCount).toBe(1);
          yield* play
            .expect(HtmlLocator.role("button", { name: /Bluesky Studio/u }))
            .toHaveCount(0);

          // 5. Board layout displays aria-current="true" on active card
          yield* play.click(HtmlLocator.role("button", { name: "Display" }));
          yield* play.click(HtmlLocator.role("tab", { name: "Board" }));
          yield* play.click(HtmlLocator.role("button", { name: /North Studio IG/u }));
          yield* play
            .expect(HtmlLocator.role("button", { name: /North Studio IG/u }))
            .toHaveAttribute("aria-current", "true");
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/north-studio/channels" }),
            makeSignedInAuth(),
            OfflineConnectCommandsLayer,
            domainsLayer,
          ]),
        );
      }),
  );

  it.effect(
    "drives ConnectChannelDialog across OAuth start, secret multi-account Choose picker, reconnect mode, and WorkspaceNotFound cache purge",
    () =>
      Effect.gen(function* () {
        resetPurgeBarrierForTests();
        const ws1Key = JSON.stringify([
          workspaceCachePrefix(testUser.id, wsId),
          "social-accounts/Roster",
          "{}",
        ]);
        const ws2Key = JSON.stringify([
          workspaceCachePrefix(testUser.id, wsTwoId),
          "social-accounts/Roster",
          "{}",
        ]);
        const freshValue = JSON.stringify({ value: ["cached"], timestamp: 0, savedAt: 0 });
        const backend = makeMemoryIdbBackend(
          new Map([
            [ws1Key, freshValue],
            [ws2Key, freshValue],
          ]),
        );

        const roster = new Map<string, RosterEntry>();
        let workspaces: Array<Belonging> = [northWorkspace, southWorkspace];
        const redirectedUrls: Array<string> = [];
        const sentRequests: Array<{
          readonly url: string;
          readonly body: unknown;
          readonly workspaceHeader: string | null;
        }> = [];
        let secretCallCount = 0;
        let resolveHeldSecret: (() => void) | null = null;
        const pendingStorage = makeMemoryPendingOAuthStorage();

        const readWorkspaceHeader = (headers: RequestInit["headers"]): string | null => {
          if (headers === undefined) {
            return null;
          }
          if (headers instanceof Headers) {
            return headers.get("peal-workspace");
          }
          if (Array.isArray(headers)) {
            const match = headers.find(([key]) => key.toLowerCase() === "peal-workspace");
            return match?.[1] ?? null;
          }
          const rec = headers as Record<string, string | undefined>;
          return rec["peal-workspace"] ?? null;
        };

        const connectFetch: typeof fetch = async (input, init) => {
          const url = requestUrlOf(input);
          const body = Schema.is(Schema.String)(init?.body) ? JSON.parse(init.body) : null;
          sentRequests.push({
            url,
            body,
            workspaceHeader: readWorkspaceHeader(init?.headers),
          });

          if (url.endsWith("/api/v1/social-accounts/connect")) {
            return new Response(JSON.stringify({ platforms: sampleConnectPlatforms }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("/api/v1/social-accounts/connect/bluesky/secret")) {
            secretCallCount += 1;
            if (secretCallCount === 1) {
              return new Response(
                JSON.stringify({
                  _tag: "Choose",
                  selection: "sel-bsky-1",
                  options: [
                    {
                      platformAccountId: "did:plc:1",
                      handle: "studio.bsky.social",
                      displayName: "Studio Primary",
                    },
                    {
                      platformAccountId: "did:plc:2",
                      handle: "alt.bsky.social",
                      displayName: "Studio Alt",
                    },
                  ],
                }),
                { status: 200, headers: { "content-type": "application/json" } },
              );
            }
            // Hold reconnect submit briefly so test verifies submitting close-guard, then return 409 AlreadyConnected
            await new Promise<void>((resolve) => {
              resolveHeldSecret = resolve;
            });
            return new Response(JSON.stringify({ _tag: "AlreadyConnected" }), {
              status: 409,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("/api/v1/social-accounts/connect/bluesky/accounts")) {
            roster.clear();
            roster.set(accBsky, {
              platform: "bluesky",
              login: null,
              handle: "studio.bsky.social",
              displayName: "Studio Primary",
              avatarUrl: null,
              label: null,
              status: "active",
              reconnectNeeded: false,
              tokenExpiresAt: null,
              tokenRenews: true,
              connectedAt: DateTime.makeUnsafe("2026-12-12T10:00:00Z"),
            });
            return new Response(
              JSON.stringify({
                _tag: "Connected",
                socialAccountIds: [accBsky],
                accounts: [
                  {
                    socialAccountId: accBsky,
                    handle: "studio.bsky.social",
                    displayName: "Studio Primary",
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.endsWith("/api/v1/social-accounts/connect/mastodon")) {
            return new Response(
              JSON.stringify({
                url: "https://mastodon.social/oauth/authorize?state=abc",
                expiresAt: "2099-01-01T00:00:00Z",
                redirectUri: "http://localhost:3001/connect/mastodon/callback",
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("not found", { status: 404 });
        };

        const domainsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces }),
            BySlug: () => Effect.succeed(northWorkspace),
          },
          socialAccountsClient: {
            Roster: {
              snapshot: () =>
                Effect.succeed({ state: { accounts: Object.fromEntries(roster) }, cursor: 1 }),
              watch: () => Stream.never,
            },
            Details: {
              snapshot: (key: string) => {
                const entry = roster.get(key);
                return entry === undefined
                  ? Effect.fail(AccountNotFound.make({ accountId: SocialAccountId.make(key) }))
                  : Effect.succeed({
                      state: {
                        _tag: "Present" as const,
                        workspaceId: wsId,
                        platform: entry.platform,
                        login: entry.login,
                        handle: entry.handle,
                        displayName: entry.displayName,
                        avatarUrl: entry.avatarUrl,
                        label: entry.label,
                        status: entry.status,
                        reconnectNeeded: entry.reconnectNeeded,
                        reconnectReason: null,
                        scopes: [],
                        tokenExpiresAt: entry.tokenExpiresAt,
                        tokenRenews: entry.tokenRenews,
                        connectedAt: entry.connectedAt,
                      },
                      cursor: 1,
                    });
              },
              watch: () => Stream.never,
            },
            DisableAccount: () => {
              workspaces = [southWorkspace];
              return Effect.fail(new WorkspaceNotFound());
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // 1. Empty state opens ConnectChannelDialog via `c` shortcut and loads live platforms
          yield* play.expect(Locator.text("No channels connected yet")).toHaveCount(1);
          yield* play.press("c");
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Connect a channel" }))
            .toHaveCount(1);

          // 2. Search for Bluesky, validate missing secret, then complete Choose multi-account flow
          yield* play.type(HtmlLocator.placeholder("Filter platforms…"), "blue");
          yield* play.click(HtmlLocator.role("button", { name: /Bluesky/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Connect Bluesky" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Enter a token or app password to connect.");
          yield* play.expect(HtmlLocator.label("App password or webhook secret")).toHaveAttributes({
            "aria-invalid": "true",
            "aria-describedby": "connect-channel-error",
          });

          yield* play.type(HtmlLocator.label("Handle or channel identifier"), "studio.bsky.social");
          yield* play.type(
            HtmlLocator.label("App password or webhook secret"),
            "synthetic-app-secret",
          );
          yield* play.click(HtmlLocator.role("button", { name: "Connect Bluesky" }));

          // Multi-account Choose picker appears; uncheck second option and confirm first
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Choose accounts to connect" }))
            .toHaveCount(1);
          yield* play.click(HtmlLocator.role("checkbox", { name: /Studio Alt/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Connect selected" }));

          // Dialog closes and live Roster refreshes showing Studio Primary
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Connect a channel" }))
            .toHaveCount(0);
          yield* play
            .expect(HtmlLocator.role("button", { name: /Studio Primary/u }))
            .toHaveCount(1);

          // 2b. Reconnect mode from ChannelInspectorPanel pre-locks platform, hides "All platforms",
          // sends socialAccountId, blocks Escape/close while submitting, and surfaces 409 AlreadyConnected
          yield* play.click(HtmlLocator.role("button", { name: /Studio Primary/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Reconnect" }));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Reconnect Studio Primary" }))
            .toHaveCount(1);
          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("dialog"),
                HtmlLocator.role("button", { name: "All platforms" }),
              ),
            )
            .toHaveCount(0);
          yield* play.type(
            HtmlLocator.label("App password or webhook secret"),
            "synthetic-reconnect-secret",
          );
          yield* play.click(HtmlLocator.role("button", { name: "Connect Bluesky" }));
          // Submitting disables Cancel & Close and blocks Dialog RequestedClose (backdrop click)
          yield* play.expect(HtmlLocator.role("button", { name: "Cancel" })).toBeDisabled();
          yield* play.expect(HtmlLocator.role("button", { name: "Close" })).toBeDisabled();
          yield* play.click(Locator.attr("data-dialog-backdrop"));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Reconnect Studio Primary" }))
            .toHaveCount(1);
          resolveHeldSecret?.();
          yield* play
            .expect(Locator.inside(HtmlLocator.role("dialog"), HtmlLocator.role("alert")))
            .toHaveText("That account is already connected to a workspace.");
          // Once settled, backdrop click fires RequestedClose and dismisses the dialog
          yield* play.click(Locator.attr("data-dialog-backdrop"));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Reconnect Studio Primary" }))
            .toHaveCount(0);
          // Background shortcuts (`j`/`x`) stay isolated while ConnectChannelDialog is open
          yield* play.press("c");
          yield* play.press("x");
          yield* play.expectIgnored();
          yield* play.expect(Locator.text("1 selected")).toHaveCount(0);
          yield* play.click(HtmlLocator.role("button", { name: "Close" }));
          expect(
            sentRequests.some(
              (req) =>
                req.url.endsWith("/api/v1/social-accounts/connect/bluesky/secret") &&
                isSecretConnectBody(req.body) &&
                req.body.identifier === "studio.bsky.social" &&
                req.body.secret === "synthetic-app-secret",
            ),
          ).toBe(true);
          expect(
            sentRequests.some(
              (req) =>
                req.url.endsWith("/api/v1/social-accounts/connect/bluesky/secret") &&
                isSecretReconnectBody(req.body) &&
                req.body.socialAccountId === accBsky &&
                req.body.secret === "synthetic-reconnect-secret",
            ),
          ).toBe(true);

          // 3. OAuth start with server host validation (Mastodon) calls navigateToUrl
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("main"),
              HtmlLocator.role("button", { name: "Connect platform" }),
            ),
          );
          yield* play.click(HtmlLocator.role("button", { name: /Mastodon/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Continue to Mastodon" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Enter the server address to continue.");
          yield* play.type(HtmlLocator.label("Server host"), "mastodon.social");
          yield* play.click(HtmlLocator.role("button", { name: "Continue to Mastodon" }));
          expect(redirectedUrls).toEqual(["https://mastodon.social/oauth/authorize?state=abc"]);
          // Pending OAuth context is saved in tab storage and dialog remains dismissible (BFCache-safe)
          expect(pendingStorage.current()).toMatchObject({
            workspaceId: wsId,
            workspaceSlug: "north-studio",
            platform: "mastodon",
          });
          yield* play.click(HtmlLocator.role("button", { name: "Cancel" }));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Connect a channel" }))
            .toHaveCount(0);

          // 4. Verify peal-workspace header was sent on /secret, /accounts, and OAuth /start
          expect(
            sentRequests.some(
              (req) =>
                req.url.endsWith("/api/v1/social-accounts/connect/bluesky/secret") &&
                req.workspaceHeader === wsId,
            ),
          ).toBe(true);
          expect(
            sentRequests.some(
              (req) =>
                req.url.endsWith("/api/v1/social-accounts/connect/bluesky/accounts") &&
                req.workspaceHeader === wsId &&
                JSON.stringify(req.body).includes("did:plc:1") &&
                !JSON.stringify(req.body).includes("did:plc:2"),
            ),
          ).toBe(true);
          expect(
            sentRequests.some(
              (req) =>
                req.url.endsWith("/api/v1/social-accounts/connect/mastodon") &&
                req.workspaceHeader === wsId,
            ),
          ).toBe(true);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/north-studio/channels" }),
            makeSignedInAuth(backend),
            makeConnectCommandsLayer({
              fetchImpl: connectFetch,
              pendingStorage,
              navigateToUrl: (url) => {
                redirectedUrls.push(url);
              },
            }),
            domainsLayer,
          ]),
        );

        // 5. WorkspaceNotFound during ChannelsScreen mutation purges ONLY ws-north IDB cache
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.click(HtmlLocator.role("checkbox", { name: "Select Studio Primary" }));
          yield* play.click(HtmlLocator.role("button", { name: "Actions" }));
          yield* play.click(HtmlLocator.role("option", { name: "Disable" }));
          yield* Effect.yieldNow;
          expect(backend.entries.has(ws1Key)).toBe(false);
          expect(backend.entries.has(ws2Key)).toBe(true);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/north-studio/channels" }),
            makeSignedInAuth(backend),
            OfflineConnectCommandsLayer,
            domainsLayer,
          ]),
        );
      }),
  );

  it.effect(
    "completes ConnectCallbackScreen with peal-workspace header for wordpress-com normalization, Choose multi-account selection, Unauthorized Choose recovery, and OAuth refusal errors",
    () =>
      Effect.gen(function* () {
        const callbackPosts: Array<{
          readonly url: string;
          readonly body: unknown;
          readonly workspaceHeader: string | null;
        }> = [];
        let chooseUnauthorized = false;

        const readWorkspaceHeader = (headers: RequestInit["headers"]): string | null => {
          if (headers === undefined) {
            return null;
          }
          if (headers instanceof Headers) {
            return headers.get("peal-workspace");
          }
          if (Array.isArray(headers)) {
            const match = headers.find(([key]) => key.toLowerCase() === "peal-workspace");
            return match?.[1] ?? null;
          }
          const rec = headers as Record<string, string | undefined>;
          return rec["peal-workspace"] ?? null;
        };

        const callbackFetch: typeof fetch = async (input, init) => {
          const url = requestUrlOf(input);
          const body = Schema.is(Schema.String)(init?.body) ? JSON.parse(init.body) : null;
          callbackPosts.push({
            url,
            body,
            workspaceHeader: readWorkspaceHeader(init?.headers),
          });

          if (url.endsWith("/api/v1/social-accounts/connect/wordpressCom/callback")) {
            return new Response(
              JSON.stringify({
                _tag: "Connected",
                socialAccountIds: [accBsky],
                accounts: [
                  {
                    socialAccountId: accBsky,
                    handle: "northstudio.wordpress.com",
                    displayName: "North Studio Blog",
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.endsWith("/api/v1/social-accounts/connect/instagram/callback")) {
            if (isCallbackErrorBody(body) && body.error === "access_denied") {
              return new Response(JSON.stringify({ _tag: "SignInRefused", reason: "denied" }), {
                status: 422,
                headers: { "content-type": "application/json" },
              });
            }
            return new Response(
              JSON.stringify({
                _tag: "Choose",
                selection: "sel-ig-1",
                options: [
                  {
                    platformAccountId: "ig-1",
                    handle: "northstudio",
                    displayName: "North Studio IG",
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.endsWith("/api/v1/social-accounts/connect/instagram/accounts")) {
            if (chooseUnauthorized) {
              return new Response(JSON.stringify({ _tag: "Unauthorized" }), {
                status: 401,
                headers: { "content-type": "application/json" },
              });
            }
            return new Response(
              JSON.stringify({
                _tag: "Connected",
                socialAccountIds: [accIg],
                accounts: [
                  {
                    socialAccountId: accIg,
                    handle: "northstudio",
                    displayName: "North Studio IG",
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("not found", { status: 404 });
        };

        const domainsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
            BySlug: () => Effect.succeed(northWorkspace),
          },
        });

        // 1. `/connect/wordpress-com/callback` normalizes to `wordpressCom`, sends peal-workspace, and clears pending context
        const wpPending = makeMemoryPendingOAuthStorage({
          workspaceId: wsId,
          workspaceSlug: "north-studio",
          platform: "wordpressCom",
          savedAt: 0,
        });
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Channel connected" }))
            .toHaveText("Channel connected");
          yield* play.expect(Locator.text("North Studio Blog")).toHaveCount(1);
          expect(wpPending.current()).toBeNull();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({
              routes: AppRoute,
              url: "/connect/wordpress-com/callback?state=st-wp&code=code-wp",
            }),
            makeSignedInAuth(),
            makeConnectCommandsLayer({ fetchImpl: callbackFetch, pendingStorage: wpPending }),
            domainsLayer,
          ]),
        );

        // 2. Multi-account Choose picker validates empty selection with aria-describedby before POST /accounts
        const igPending = makeMemoryPendingOAuthStorage({
          workspaceId: wsTwoId,
          workspaceSlug: "south-brand",
          platform: "instagram",
          savedAt: 0,
        });
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Choose accounts to connect" }))
            .toHaveText("Choose accounts to connect");
          // Uncheck the only option and attempt submit -> scoped alert with aria-describedby
          yield* play.click(HtmlLocator.role("checkbox", { name: /North Studio IG/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Connect selected" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Select at least one account to connect.");
          yield* play
            .expect(HtmlLocator.role("group", { name: "Choose accounts to connect" }))
            .toHaveAttribute("aria-describedby", "connect-callback-error");
          // Re-check and complete cleanly
          yield* play.click(HtmlLocator.role("checkbox", { name: /North Studio IG/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Connect selected" }));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Channel connected" }))
            .toHaveText("Channel connected");
          yield* play.expect(Locator.text("Connected 1 channel to your workspace.")).toHaveCount(1);
          expect(igPending.current()).toBeNull();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({
              routes: AppRoute,
              url: "/connect/instagram/callback?state=st-ig&code=code-ig",
            }),
            makeSignedInAuth(),
            makeConnectCommandsLayer({ fetchImpl: callbackFetch, pendingStorage: igPending }),
            domainsLayer,
          ]),
        );

        // 3. Unauthorized during Choose submit transitions to Error view with "Sign in" button
        chooseUnauthorized = true;
        const igAuthPending = makeMemoryPendingOAuthStorage({
          workspaceId: wsId,
          workspaceSlug: "north-studio",
          platform: "instagram",
          savedAt: 0,
        });
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.click(HtmlLocator.role("button", { name: "Connect selected" }));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Connection could not be completed" }))
            .toHaveText("Connection could not be completed");
          yield* play.expect(HtmlLocator.role("button", { name: "Sign in" })).toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({
              routes: AppRoute,
              url: "/connect/instagram/callback?state=st-ig-auth&code=code-ig",
            }),
            makeSignedInAuth(),
            makeConnectCommandsLayer({ fetchImpl: callbackFetch, pendingStorage: igAuthPending }),
            domainsLayer,
          ]),
        );
        chooseUnauthorized = false;

        // 4. Denied OAuth callback displays clear error alert without leaking raw platform text
        const deniedPending = makeMemoryPendingOAuthStorage({
          workspaceId: wsId,
          workspaceSlug: "north-studio",
          platform: "instagram",
          savedAt: 0,
        });
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Authorization was cancelled on the platform.");
          yield* play
            .expect(HtmlLocator.role("button", { name: "Back to Channels" }))
            .toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({
              routes: AppRoute,
              url: "/connect/instagram/callback?state=st-denied&error=access_denied",
            }),
            makeSignedInAuth(),
            makeConnectCommandsLayer({ fetchImpl: callbackFetch, pendingStorage: deniedPending }),
            domainsLayer,
          ]),
        );

        // 5. Missing pending tab context rejects cleanly with invalid-state message before hitting server
        const postCountBeforeMissing = callbackPosts.length;
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText(
              "This connection request expired or was already used. Start again from Channels.",
            );
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({
              routes: AppRoute,
              url: "/connect/instagram/callback?state=st-orphan&code=code-orphan",
            }),
            makeSignedInAuth(),
            makeConnectCommandsLayer({
              fetchImpl: callbackFetch,
              pendingStorage: makeMemoryPendingOAuthStorage(null),
            }),
            domainsLayer,
          ]),
        );
        expect(callbackPosts.length).toBe(postCountBeforeMissing);

        expect(
          callbackPosts.some(
            (p) =>
              p.url.endsWith("/api/v1/social-accounts/connect/wordpressCom/callback") &&
              p.workspaceHeader === wsId,
          ),
        ).toBe(true);
        expect(
          callbackPosts.some(
            (p) =>
              p.url.endsWith("/api/v1/social-accounts/connect/instagram/accounts") &&
              p.workspaceHeader === wsTwoId,
          ),
        ).toBe(true);
      }),
  );
});
