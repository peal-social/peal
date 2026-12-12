import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Redacted, Stream } from "effect";
import { Query } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { KeyId } from "peal-domain-access/Key/Key.id";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { AutomationId } from "peal-domain-inbox/Automation/Automation.id";
import { defaultEmail } from "peal-domain-notifications/Preferences/Email";
import { FeedAddress } from "peal-domain-publishing/Feeds/Address";
import { FeedId } from "peal-domain-publishing/Feeds/Feed.id";
import { RecyclingRuleId } from "peal-domain-publishing/Recycling/RecyclingRule.id";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";
import {
  AccessUI,
  InboxUI,
  LegalUI,
  NotificationsUI,
  PublishingUI,
  ShortLinksUI,
  SocialAccountsUI,
} from "#api/domain-ui.ts";
import { CurrentSessionQuery, ShowToastCommand } from "#app-context.ts";
import {
  AuthDisableTwoFactorCommand,
  AuthEnableTwoFactorCommand,
  AuthListSessionsCommand,
  AuthRevokeOtherSessionsCommand,
  AuthRevokeSessionCommand,
  AuthUpdateLocaleCommand,
  AuthVerifyTotpCommand,
} from "#auth/commands.ts";
import { createTranslator } from "#i18n/translator.ts";
import {
  AccountPreferencesPage,
  AccountProfilePage,
  AccountSecurityPage,
  MembersSettingsPage,
  NotificationSettingsPage,
  ShortLinksSettingsPage,
} from "#pages/settings.ts";
import {
  CommentRulesSettingsPage,
  FeedsSettingsPage,
  RecyclingSettingsPage,
} from "#pages/settings/automations.ts";
import { MessagesSettingsPage } from "#pages/settings/messaging-ai.ts";
import {
  ApiKeysSettingsPage,
  PartnerSettingsPage,
  SecuritySettingsPage,
} from "#pages/settings/security.ts";

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const userId = UserId.make("user_owner_synthetic");
const accountId = SocialAccountId.make("sa_00000000000000000000000000000021");
const postId = PostId.make("post_000000000000000000000000000001");
const recyclingRuleId = RecyclingRuleId.make("rcy_000000000000000000000000000001");
const automationId = AutomationId.make("aut_000000000000000000000000000001");
const feedId = FeedId.make("fed_000000000000000000000000000001");
const partnerKeyId = KeyId.make("key_000000000000000000000000000001");
const shortCode = ShortCode.make("abc1234");
const postTargetId = PostTargetId.make("tgt_000000000000000000000000000001");
const noopToast = ShowToastCommand.toLayer(Effect.succeed(() => Effect.void));
const unexpected = () => Effect.die(new Error("unexpected command call in test"));

const syntheticUser = {
  activeWorkspaceId: wsId,
  email: "owner@example.invalid",
  emailVerified: true,
  id: userId,
  impersonatedBy: null,
  language: "en",
  name: "Synthetic Owner",
  role: "user",
  twoFactorEnabled: false,
};

const emptyShelf = {
  defaultQueue: null,
  defaultSignatures: [],
  endedFollowUpRule: [],
  endedRecyclingRule: [],
  feed: [],
  followUpRule: [],
  queue: [],
  recyclingRule: [],
  set: [],
  signature: [],
  tag: [],
};

describe("Remaining Settings & Account Pages (Effect UI)", () => {
  it.effect(
    "MessagesSettingsPage allows and revokes OAuth applications and renders messaging channel settings",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const allowed: string[] = [];
        const disallowed: string[] = [];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
          ),
          InboxUI.Abilities.toLayer(Effect.succeed(unexpected)),
          InboxUI.Messaging.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
          ),
          InboxUI.TurnOffMessages.toLayer(Effect.succeed(unexpected)),
          InboxUI.TurnOnMessages.toLayer(Effect.succeed(unexpected)),
          InboxUI.Applications.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({ applications: ["app_existing_01"] }),
              }),
            ),
          ),
          InboxUI.AllowApplication.toLayer(
            Effect.succeed(({ input }) => {
              allowed.push(input.clientId);

              return Effect.succeed({
                commandId: "cmd-allow-1",
                commits: [],
                receipt: { stream: "inbox", version: 2 },
                reply: undefined,
              });
            }),
          ),
          InboxUI.DisallowApplication.toLayer(
            Effect.succeed(({ input }) => {
              disallowed.push(input.clientId);

              return Effect.succeed({
                commandId: "cmd-disallow-1",
                commits: [],
                receipt: { stream: "inbox", version: 3 },
                reply: undefined,
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(MessagesSettingsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          yield* play.expect(Locator.text("app_existing_01")).toExist();
          yield* play.expect(Locator.attr("data-slot", "list-frame")).toBeAbsent();
          yield* play
            .expect(Locator.inside(Locator.attr("data-slot", "settings-card"), Locator.tag("form")))
            .toExist();

          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("InboxMessages.settings.revoke") }),
          );
          expect(disallowed).toEqual(["app_existing_01"]);

          yield* play.type(
            HtmlLocator.label(tr.t("InboxMessages.settings.clientId")),
            "app_partner_02",
          );
          yield* play.submit(Locator.tag("form"));
          expect(allowed).toEqual(["app_partner_02"]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "RecyclingSettingsPage stops a kept recycling rule and preserves commandId on Unknown retry",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const stopCommandIds: Array<string | undefined> = [];
        let attempts = 0;

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          PublishingUI.Shelf.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({ ...emptyShelf, recyclingRule: [recyclingRuleId] }),
              }),
            ),
          ),
          PublishingUI.RecyclingCard.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Kept" as const,
                  anchorAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                  due: null,
                  ending: { count: null, until: null },
                  interval: { count: 7, unit: "days" as const },
                  lastDueAt: DateTime.makeUnsafe("2026-12-08T10:00:00Z"),
                  made: 3,
                  nextDueAt: DateTime.makeUnsafe("2026-12-15T10:00:00Z"),
                  queueId: null,
                  resumptions: 0,
                  sourcePostId: postId,
                  starter: { userId },
                  status: { _tag: "Active" as const },
                  timeZone: TimeZone.make("UTC"),
                  variants: [],
                  workspaceId: wsId,
                }),
              }),
            ),
          ),
          PublishingUI.StopRecycling.toLayer(
            Effect.succeed((args) => {
              stopCommandIds.push(args.commandId);
              attempts += 1;

              if (attempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-stop-recycling-11",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-stop-recycling-11",
                commits: [],
                receipt: { stream: "publishing", version: 2 },
                reply: { made: 3, nextDueAt: null, status: "Ended" as const },
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(RecyclingSettingsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          yield* play.expect(Locator.text(postId)).toExist();
          yield* play.expect(Locator.text(tr.t("Recycling.made", { made: 3 }))).toExist();

          yield* play.click(HtmlLocator.role("button", { name: "Stop" }));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(stopCommandIds).toEqual([undefined, "cmd-stop-recycling-11"]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "CommentRulesSettingsPage pauses an active rule and preserves commandId on Unknown retry",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const pauseIds: Array<string | undefined> = [];
        let attempts = 0;

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          InboxUI.Automations.toLayer(
            Effect.succeed(() =>
              Effect.succeed([
                {
                  answersFrom: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                  automationId,
                  keywords: ["pricing", "demo"],
                  paused: false,
                  repliesToday: 0,
                  reply: "Thanks for reaching out!",
                  scope: { _tag: "SocialAccount" as const, socialAccountId: accountId },
                  startedBy: userId,
                },
              ]),
            ),
          ),
          InboxUI.ResumeAutomation.toLayer(Effect.succeed(unexpected)),
          InboxUI.StopAutomation.toLayer(Effect.succeed(unexpected)),
          InboxUI.PauseAutomation.toLayer(
            Effect.succeed((args) => {
              pauseIds.push(args.commandId);
              attempts += 1;

              if (attempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-pause-auto-22",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-pause-auto-22",
                commits: [],
                receipt: { stream: "inbox", version: 2 },
                reply: undefined,
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(CommentRulesSettingsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          yield* play.expect(Locator.text("pricing, demo")).toExist();
          yield* play.expect(Locator.text("Thanks for reaching out!")).toExist();

          yield* play.click(HtmlLocator.role("button", { name: "Pause" }));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(pauseIds).toEqual([undefined, "cmd-pause-auto-22"]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "FeedsSettingsPage removes a followed RSS feed and preserves commandId on Unknown retry",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const removeIds: Array<string | undefined> = [];
        let attempts = 0;

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          PublishingUI.Shelf.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({ ...emptyShelf, feed: [feedId] }),
              }),
            ),
          ),
          PublishingUI.FeedCard.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Following" as const,
                  address: FeedAddress.make("https://blog.example.invalid/rss.xml"),
                  baseline: false,
                  etag: null,
                  failingSince: null,
                  lastFailure: null,
                  lastModified: null,
                  mode: { _tag: "Draft" as const },
                  nextReadAt: null,
                  pendingRead: null,
                  reads: 1,
                  seen: [],
                  since: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                  socialAccounts: [{ socialAccountId: accountId }],
                  starter: { userId },
                  status: { _tag: "Active" as const },
                  template: "{{title}}",
                  title: "Maple Engineering Blog",
                  today: { day: "2026-12-08", made: 0 },
                  workspaceId: wsId,
                }),
              }),
            ),
          ),
          PublishingUI.RemoveFeed.toLayer(
            Effect.succeed((args) => {
              removeIds.push(args.commandId);
              attempts += 1;

              if (attempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-remove-feed-33",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-remove-feed-33",
                commits: [],
                receipt: { stream: "publishing", version: 2 },
                reply: undefined,
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(FeedsSettingsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          yield* play.expect(Locator.text("Maple Engineering Blog")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: "Remove feed" }));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(removeIds).toEqual([undefined, "cmd-remove-feed-33"]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "PartnerSettingsPage respects SelfService, opens partner accounts, edits branding/return origins, issues & revokes keys, lists customers, and closes partner accounts",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const openCalls: Array<{ readonly name: string; readonly commandId: string | undefined }> =
          [];
        let openAttempts = 0;

        // 1. Staff-only mode (SelfService.canOpen === false): shows askOperator instead of open form.
        const staffOnlyLayers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          noopToast,
          AccessUI.Partnership.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 0, state: Option.none() })),
          ),
          AccessUI.PartnerKeys.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 0, state: Option.none() })),
          ),
          AccessUI.SelfService.toLayer(Effect.succeed(() => Effect.succeed({ canOpen: false }))),
          AccessUI.OpenPartner.toLayer(Effect.succeed(unexpected)),
          AccessUI.UpdatePartner.toLayer(Effect.succeed(unexpected)),
          AccessUI.ClosePartner.toLayer(Effect.succeed(unexpected)),
          AccessUI.RevokePartnerKey.toLayer(Effect.succeed(unexpected)),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PartnerSettingsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          yield* play.expect(Locator.text(tr.t("WorkspaceSettings.partner.askOperator"))).toExist();
          yield* play.expect(Locator.tag("form")).toBeAbsent();
        }).pipe(Effect.provide(staffOnlyLayers));

        // 2. Self-service mode: shows Open Partner form even when Partnership stream is empty (Option.none) and preserves commandId on retry.
        const freshLayers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          noopToast,
          AccessUI.Partnership.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 0, state: Option.none() })),
          ),
          AccessUI.PartnerKeys.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 0, state: Option.none() })),
          ),
          AccessUI.SelfService.toLayer(Effect.succeed(() => Effect.succeed({ canOpen: true }))),
          AccessUI.UpdatePartner.toLayer(Effect.succeed(unexpected)),
          AccessUI.ClosePartner.toLayer(Effect.succeed(unexpected)),
          AccessUI.RevokePartnerKey.toLayer(Effect.succeed(unexpected)),
          AccessUI.OpenPartner.toLayer(
            Effect.succeed((args) => {
              openCalls.push({ commandId: args.commandId, name: args.input.name });
              openAttempts += 1;

              if (openAttempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-open-partner-44",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-open-partner-44",
                commits: [],
                receipt: { stream: "access", version: 1 },
                reply: undefined,
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PartnerSettingsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          yield* play.type(
            HtmlLocator.label(tr.t("WorkspaceSettings.partner.name")),
            "Maple Agency",
          );
          yield* play.submit(Locator.tag("form"));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(openCalls).toEqual([
            { commandId: undefined, name: "Maple Agency" },
            { commandId: "cmd-open-partner-44", name: "Maple Agency" },
          ]);
        }).pipe(Effect.provide(freshLayers));

        // 3. Open partner: update branding & return origins, issue & revoke keys, and close account.
        const updatedInputs: Array<{
          readonly accentColor: string | null | undefined;
          readonly commandId: string | undefined;
          readonly connectOrigin: string | null | undefined;
          readonly logoUrl: string | null | undefined;
          readonly name: string | undefined;
          readonly returnOrigins: readonly string[] | undefined;
        }> = [];
        let updateAttempts = 0;
        const revokedKeyIds: string[] = [];
        const closedWorkspaceIds: string[] = [];
        const issuedRequests: Array<{ readonly body: unknown; readonly workspace: string | null }> =
          [];
        const oauthAppRequests: Array<{
          readonly method: string;
          readonly body: unknown;
          readonly url: string;
        }> = [];

        const originalFetch = globalThis.fetch;
        const originalLocation = globalThis.location;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            Object.defineProperty(globalThis, "location", {
              configurable: true,
              value: { origin: "http://app.test" },
            });
            globalThis.fetch = (async (input, init) => {
              const url =
                typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
              const method = (
                init?.method ?? (input instanceof Request ? input.method : "GET")
              ).toUpperCase();

              if (url.endsWith("/api/v1/oauth-apps") && method === "GET") {
                return Response.json({ items: [] }, { status: 200 });
              }

              if (url.endsWith("/api/v1/oauth-apps") && method === "POST") {
                const bodyText =
                  typeof init?.body === "string"
                    ? init.body
                    : init?.body instanceof Uint8Array
                      ? new TextDecoder().decode(init.body)
                      : input instanceof Request
                        ? await input.clone().text()
                        : "{}";
                const parsed = JSON.parse(bodyText) as {
                  readonly clientId: string;
                  readonly name: string;
                  readonly platform: string;
                };
                oauthAppRequests.push({ body: parsed, method: "POST", url });

                return Response.json(
                  {
                    clientId: parsed.clientId,
                    id: "oa_syn_partner_1",
                    name: parsed.name,
                    platform: parsed.platform,
                  },
                  { status: 200 },
                );
              }

              if (url.includes("/api/v1/oauth-apps/") && method === "DELETE") {
                oauthAppRequests.push({ body: null, method: "DELETE", url });

                return new Response(null, { status: 204 });
              }

              if (url.endsWith("/api/partner/keys")) {
                const headers = new Headers(init?.headers);
                const bodyText = typeof init?.body === "string" ? init.body : "{}";
                issuedRequests.push({
                  body: JSON.parse(bodyText),
                  workspace: headers.get("peal-workspace"),
                });

                return Response.json(
                  {
                    key: "peal_partner_syn_secret_value_999",
                    keyId: "key_new_syn",
                    start: "peal_partner_syn_",
                  },
                  { status: 201 },
                );
              }

              return new Response("not mocked", { status: 404 });
            }) as typeof fetch;
          }),
          () =>
            Effect.sync(() => {
              globalThis.fetch = originalFetch;
              Object.defineProperty(globalThis, "location", {
                configurable: true,
                value: originalLocation,
              });
            }),
        );

        const openLayers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          noopToast,
          AccessUI.Partnership.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Open" as const,
                  accentColor: null,
                  customers: {},
                  logoUrl: null,
                  name: "Maple Agency",
                  returnOrigins: [],
                }),
              }),
            ),
          ),
          AccessUI.PartnerKeys.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  keys: {
                    [partnerKeyId]: {
                      createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                      expiresAt: null,
                      makerId: userId,
                      name: "Partner Deploy Key",
                      permissions: ["post:read"],
                      revokedAt: null,
                      scopes: ["workspaces:read" as const],
                      start: "peal_pk_syn",
                    },
                  },
                }),
              }),
            ),
          ),
          AccessUI.SelfService.toLayer(Effect.succeed(() => Effect.succeed({ canOpen: false }))),
          AccessUI.OpenPartner.toLayer(Effect.succeed(unexpected)),
          AccessUI.UpdatePartner.toLayer(
            Effect.succeed((args) => {
              updateAttempts += 1;
              updatedInputs.push({
                accentColor: args.input.accentColor,
                commandId: args.commandId,
                connectOrigin: args.input.connectOrigin,
                logoUrl: args.input.logoUrl,
                name: args.input.name,
                returnOrigins: args.input.returnOrigins,
              });

              if (updateAttempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-update-partner-77",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-update-partner-77",
                commits: [],
                receipt: { stream: "access", version: 2 },
                reply: undefined,
              });
            }),
          ),
          AccessUI.ClosePartner.toLayer(
            Effect.succeed(({ input }) => {
              closedWorkspaceIds.push(input.workspaceId);

              return Effect.succeed({
                commandId: "cmd-close-partner-1",
                commits: [],
                receipt: { stream: "access", version: 3 },
                reply: undefined,
              });
            }),
          ),
          AccessUI.RevokePartnerKey.toLayer(
            Effect.succeed(({ input }) => {
              revokedKeyIds.push(input.keyId);

              return Effect.succeed({
                commandId: "cmd-revoke-partner-key",
                commits: [],
                receipt: { stream: "access", version: 2 },
                reply: { revoked: true },
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(PartnerSettingsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          yield* play
            .expect(
              HtmlLocator.role("heading", {
                level: 2,
                name: tr.t("WorkspaceShell.pages.partner"),
              }),
            )
            .toExist();
          yield* play
            .expect(
              HtmlLocator.role("heading", {
                level: 3,
                name: tr.t("WorkspaceSettings.partner.accountTitle"),
              }),
            )
            .toExist();
          yield* play.expect(Locator.attr("data-slot", "list-frame")).toBeAbsent();
          yield* play.expect(Locator.text("Maple Agency")).toExist();
          yield* play.expect(Locator.text("Partner Deploy Key (peal_pk_syn…)")).toExist();

          // Invalid low-contrast accent is refused client-side before calling UpdatePartner
          yield* play.type(HtmlLocator.label(tr.t("WorkspaceSettings.partner.accent")), "#FAFAFA");
          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("WorkspaceSettings.partner.save") }),
          );
          yield* play
            .expect(Locator.text(tr.t("WorkspaceSettings.partner.refusals.accentColor")))
            .toExist();
          expect(updatedInputs).toHaveLength(0);

          // Valid branding + custom connect domain + return origins submits UpdatePartner and retries Unknown with same commandId
          yield* play.type(
            HtmlLocator.label(tr.t("WorkspaceSettings.partner.logo")),
            "https://cdn.example.com/maple.svg",
          );
          yield* play.type(HtmlLocator.label(tr.t("WorkspaceSettings.partner.accent")), "#1d4ed8");
          yield* play.type(
            HtmlLocator.label(tr.t("WorkspaceSettings.partner.connectOrigin")),
            "https://connect.maple.example",
          );
          yield* play.type(
            HtmlLocator.label(tr.t("WorkspaceSettings.partner.origins")),
            "https://app.example.com\nhttp://localhost:3000",
          );
          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("WorkspaceSettings.partner.save") }),
          );
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(updatedInputs).toEqual([
            {
              accentColor: "#1D4ED8",
              commandId: undefined,
              connectOrigin: "https://connect.maple.example",
              logoUrl: "https://cdn.example.com/maple.svg",
              name: "Maple Agency",
              returnOrigins: ["https://app.example.com", "http://localhost:3000"],
            },
            {
              accentColor: "#1D4ED8",
              commandId: "cmd-update-partner-77",
              connectOrigin: "https://connect.maple.example",
              logoUrl: "https://cdn.example.com/maple.svg",
              name: "Maple Agency",
              returnOrigins: ["https://app.example.com", "http://localhost:3000"],
            },
          ]);

          // Issue a new partner key via PartnerKeyCreateForm and keep its secret out of MessageLog
          yield* play.type(HtmlLocator.placeholder("Production backend"), "Staging Backend");
          yield* play.click(HtmlLocator.role("button", { name: "workspaces:delete" }));
          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("WorkspaceSettings.partner.createKey") }),
          );

          yield* play.expect(Locator.text("peal_partner_syn_secret_value_999")).toExist();
          expect(JSON.stringify(play.root.log())).not.toContain(
            "peal_partner_syn_secret_value_999",
          );
          expect(issuedRequests).toHaveLength(1);
          expect(issuedRequests[0]?.workspace).toBe(wsId);

          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("WorkspaceSettings.apiKeys.done") }),
          );
          yield* play.expect(Locator.text("peal_partner_syn_secret_value_999")).toBeAbsent();

          // Revoke existing partner key
          yield* play.click(
            HtmlLocator.role("button", {
              name: tr.t("WorkspaceSettings.partner.revokeKey", { name: "Partner Deploy Key" }),
            }),
          );
          expect(revokedKeyIds).toEqual([partnerKeyId]);

          // Register and remove a partner BYO OAuth app on the home workspace without leaking its secret
          yield* play.type(
            HtmlLocator.label(tr.t("WorkspaceSettings.partner.oauthAppName")),
            "Maple Instagram App",
          );
          yield* play.type(
            HtmlLocator.label(tr.t("WorkspaceSettings.partner.oauthAppClientId")),
            "maple_ig_client_id",
          );
          yield* play.type(
            HtmlLocator.label(tr.t("WorkspaceSettings.partner.oauthAppClientSecret")),
            "maple_ig_secret_value",
          );
          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("WorkspaceSettings.partner.oauthAppAdd") }),
          );
          yield* play.expect(Locator.text("Maple Instagram App")).toExist();
          yield* play.expect(Locator.text("maple_ig_client_id")).toExist();
          expect(JSON.stringify(play.root.log())).not.toContain("maple_ig_secret_value");
          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("WorkspaceSettings.partner.oauthAppRemove") }),
          );
          yield* play.expect(Locator.text("Maple Instagram App")).toBeAbsent();
          expect(oauthAppRequests).toHaveLength(2);
          expect(oauthAppRequests[0]?.method).toBe("POST");
          expect(oauthAppRequests[1]?.method).toBe("DELETE");

          // Close partner account (two-step confirmation)
          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("WorkspaceSettings.partner.close") }),
          );
          yield* play.click(
            HtmlLocator.role("button", { name: tr.t("WorkspaceSettings.partner.close") }),
          );
          expect(closedWorkspaceIds).toEqual([wsId]);
        }).pipe(Effect.provide(openLayers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ShortLinksSettingsPage lists links and preserves commandId on Unknown default toggle retry",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const calls: Array<{
          readonly byDefault: boolean;
          readonly commandId: string | undefined;
        }> = [];
        let attempts = 0;

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          ShortLinksUI.Default.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({ byDefault: false }),
              }),
            ),
          ),
          ShortLinksUI.List.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                cursor: null,
                entries: [
                  {
                    clicks: 0,
                    code: shortCode,
                    createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                    destination: "https://maple.example.invalid/launch",
                    disabled: false,
                    part: 0,
                    postId,
                    socialAccountId: accountId,
                    targetId: postTargetId,
                    workspaceId: wsId,
                  },
                ],
              }),
            ),
          ),
          ShortLinksUI.ChooseDefault.toLayer(
            Effect.succeed((args) => {
              calls.push({ byDefault: args.input.byDefault, commandId: args.commandId });
              attempts += 1;

              if (attempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-short-default-55",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-short-default-55",
                commits: [],
                receipt: { stream: "short-links", version: 2 },
                reply: { byDefault: args.input.byDefault },
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(ShortLinksSettingsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          yield* play.expect(Locator.text("abc1234")).toExist();
          yield* play.expect(Locator.text("https://maple.example.invalid/launch")).toExist();

          yield* play.click(HtmlLocator.role("switch"));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(calls).toEqual([
            { byDefault: true, commandId: undefined },
            { byDefault: true, commandId: "cmd-short-default-55" },
          ]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "NotificationSettingsPage toggles weekly digest and preserves commandId on Unknown retry",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const calls: Array<{
          readonly weeklyDigest: boolean | undefined;
          readonly commandId: string | undefined;
        }> = [];
        let attempts = 0;

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          NotificationsUI.Choices.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  email: {
                    ...defaultEmail,
                    weeklyDigest: true,
                  },
                  everyPost: false,
                }),
              }),
            ),
          ),
          NotificationsUI.ChoosePreferences.toLayer(
            Effect.succeed((args) => {
              calls.push({
                commandId: args.commandId,
                weeklyDigest: args.input.email?.weeklyDigest,
              });
              attempts += 1;

              if (attempts === 1) {
                return Effect.fail({
                  _tag: "Unknown" as const,
                  commandId: "cmd-prefs-66",
                });
              }

              return Effect.succeed({
                commandId: args.commandId ?? "cmd-prefs-66",
                commits: [],
                receipt: { stream: "notifications", version: 2 },
                reply: {
                  email: {
                    ...defaultEmail,
                    weeklyDigest: args.input.email?.weeklyDigest ?? false,
                  },
                  everyPost: false,
                },
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(NotificationSettingsPage, {
            locale: "en",
            userId,
            workspaceId: wsId,
          });

          yield* play.click(HtmlLocator.role("switch"));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(calls).toEqual([
            { commandId: undefined, weeklyDigest: false },
            { commandId: "cmd-prefs-66", weeklyDigest: false },
          ]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect("AccountPreferencesPage updates locale preference and replays purely", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const savedLocales: string[] = [];

      const layers = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        AuthUpdateLocaleCommand.toLayer(
          Effect.succeed(({ locale }) => {
            savedLocales.push(locale);

            return Effect.void;
          }),
        ),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AccountPreferencesPage, {
          locale: "en",
          pathname: `/${wsId}/settings/preferences`,
        });

        // The compact select: open it, pick French.
        yield* play.click(
          HtmlLocator.role("combobox", { name: tr.t("AccountSettings.language.label") }),
        );
        yield* play.click(HtmlLocator.role("option", { name: "Français" }));
        expect(savedLocales).toEqual(["fr"]);
        expect(Story.fromLog(AccountPreferencesPage, play.root.log()).divergence).toBeUndefined();
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped),
  );

  it.effect("AccountProfilePage gates account closure behind exact email match confirmation", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const closedUserIds: string[] = [];

      const layers = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        noopToast,
        AccessUI.Closure.toLayer(
          Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
        ),
        LegalUI.Connections.toLayer(
          Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] })),
        ),
        AccessUI.Workspaces.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              workspaces: [
                {
                  name: "Maple Studio",
                  role: "owner" as const,
                  slug: Slug.make("maple-studio"),
                  twoStepRequired: false,
                  workspaceId: wsId,
                },
              ],
            }),
          ),
        ),
        AccessUI.CloseAccount.toLayer(
          Effect.succeed(({ input }) => {
            closedUserIds.push(input.userId);

            return Effect.succeed({
              commandId: "cmd-close-acct-1",
              commits: [],
              receipt: { stream: "access", version: 2 },
              reply: { closing: true },
            });
          }),
        ),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AccountProfilePage, {
          locale: "en",
          user: syntheticUser,
          workspaceId: wsId,
        });

        yield* play.click(
          HtmlLocator.role("button", { name: tr.t("AccountSettings.delete.open") }),
        );

        const confirmInput = HtmlLocator.role("textbox");
        yield* play.type(confirmInput, "wrong@example.invalid");
        yield* play.submit(Locator.tag("form"));
        expect(closedUserIds).toEqual([]);

        yield* play.type(confirmInput, syntheticUser.email);
        yield* play.submit(Locator.tag("form"));
        expect(closedUserIds).toEqual([userId]);
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "AccountSecurityPage runs 2FA enrollment with redacted password/TOTP and lists active sessions",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const enablePasswords: string[] = [];
        const verifiedCodes: string[] = [];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          noopToast,
          CurrentSessionQuery.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                hasPassword: true,
                measurement: null,
                origin: "https://app.example.invalid",
                user: syntheticUser,
              }),
            ),
          ),
          AuthRevokeOtherSessionsCommand.toLayer(Effect.succeed(unexpected)),
          AuthRevokeSessionCommand.toLayer(Effect.succeed(unexpected)),
          AuthListSessionsCommand.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                fresh: true,
                sessions: [
                  {
                    createdAt: "2026-12-08T08:00:00Z",
                    current: true,
                    id: "sess_current_1",
                    ipAddress: "198.51.100.1",
                    token: Redacted.make("tok-secret-never-logged"),
                    userAgent: "Synthetic Browser 1.0",
                  },
                ],
              }),
            ),
          ),
          AuthEnableTwoFactorCommand.toLayer(
            Effect.succeed(({ password }) => {
              enablePasswords.push(Redacted.value(password));

              return Effect.succeed({
                backupCodes: [Redacted.make("CODE-1111"), Redacted.make("CODE-2222")],
                totpUri: Redacted.make(
                  "otpauth://totp/Peal:owner%40example.invalid?secret=JBSWY3DPEHPK3PXP",
                ),
              });
            }),
          ),
          AuthVerifyTotpCommand.toLayer(
            Effect.succeed(({ code }) => {
              verifiedCodes.push(Redacted.value(code));

              return Effect.succeed({ userId });
            }),
          ),
          AuthDisableTwoFactorCommand.toLayer(Effect.succeed(() => Effect.void)),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(AccountSecurityPage, {
            locale: "en",
            pathname: `/${wsId}/settings/security`,
          });

          yield* play.expect(Locator.text("Synthetic Browser 1.0")).toExist();

          yield* play.click(HtmlLocator.role("button", { name: tr.t("TwoStep.turnOn") }));
          yield* play.type(HtmlLocator.label(tr.t("TwoStep.password")), "my-2fa-secret-pass");
          yield* play.submit(Locator.tag("form"));

          expect(enablePasswords).toEqual(["my-2fa-secret-pass"]);

          yield* play.type(HtmlLocator.label(tr.t("TwoStep.enterCode")), "654321");
          yield* play.submit(Locator.tag("form"));

          expect(verifiedCodes).toEqual(["654321"]);
          yield* play.expect(Locator.text("CODE-1111")).toExist();

          const serializedLog = JSON.stringify(play.root.log());
          expect(serializedLog).not.toContain("my-2fa-secret-pass");
          expect(serializedLog).not.toContain("654321");
          expect(serializedLog).not.toContain("tok-secret-never-logged");
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "MembersSettingsPage switches invite role and member role via uiSelect comboboxes",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const memberId = UserId.make("user_member_synthetic");
        const changedRoles: Array<{ readonly role: string; readonly userId: string }> = [];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          AccessUI.Members.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  invitations: {},
                  members: {
                    [userId]: "owner" as const,
                    [memberId]: "editor" as const,
                  },
                  name: "Studio",
                  slug: Slug.make("studio"),
                  twoStepRequired: false,
                }),
              }),
            ),
          ),
          AccessUI.PendingInvitations.toLayer(
            Effect.succeed(() => Effect.succeed({ invitations: [] })),
          ),
          AccessUI.ChangeRole.toLayer(
            Effect.succeed((args) => {
              changedRoles.push({ role: args.input.role, userId: args.input.userId });

              return Effect.succeed({
                commandId: "cmd-role-01",
                commits: [],
                receipt: { stream: "access", version: 2 },
                reply: {
                  members: {
                    [userId]: "owner" as const,
                    [memberId]: args.input.role,
                  },
                },
              });
            }),
          ),
          AccessUI.Invite.toLayer(Effect.succeed(() => Effect.die("not invoked"))),
          AccessUI.CancelInvitation.toLayer(Effect.succeed(() => Effect.die("not invoked"))),
          AccessUI.RemoveMember.toLayer(Effect.succeed(() => Effect.die("not invoked"))),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(MembersSettingsPage, {
            currentUserId: userId,
            locale: "en",
            workspaceId: wsId,
          });

          const inviteRoleTrigger = HtmlLocator.role("combobox", {
            name: tr.t("WorkspaceSettings.invitations.role"),
          });
          yield* play.click(inviteRoleTrigger);
          yield* play.click(
            HtmlLocator.role("option", { name: tr.t("WorkspaceSettings.role", { role: "admin" }) }),
          );
          yield* play
            .expect(inviteRoleTrigger)
            .toHaveText(tr.t("WorkspaceSettings.role", { role: "admin" }));

          const memberRoleTrigger = HtmlLocator.role("combobox", {
            name: tr.t("WorkspaceSettings.members.roleOf", { name: memberId }),
          });
          yield* play.click(memberRoleTrigger);
          yield* play.click(
            HtmlLocator.role("option", {
              name: tr.t("WorkspaceSettings.role", { role: "viewer" }),
            }),
          );

          expect(changedRoles).toEqual([{ role: "viewer", userId: memberId }]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "MembersSettingsPage scoped ClosedMemberRole does not clobber another member's open select",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const memberA = UserId.make("user_member_a");
        const memberB = UserId.make("user_member_b");

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          AccessUI.Members.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  invitations: {},
                  members: {
                    [userId]: "owner" as const,
                    [memberA]: "editor" as const,
                    [memberB]: "viewer" as const,
                  },
                  name: "Studio",
                  slug: Slug.make("studio"),
                  twoStepRequired: false,
                }),
              }),
            ),
          ),
          AccessUI.PendingInvitations.toLayer(
            Effect.succeed(() => Effect.succeed({ invitations: [] })),
          ),
          AccessUI.ChangeRole.toLayer(Effect.succeed(() => Effect.die("not invoked"))),
          AccessUI.Invite.toLayer(Effect.succeed(() => Effect.die("not invoked"))),
          AccessUI.CancelInvitation.toLayer(Effect.succeed(() => Effect.die("not invoked"))),
          AccessUI.RemoveMember.toLayer(Effect.succeed(() => Effect.die("not invoked"))),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(MembersSettingsPage, {
            currentUserId: userId,
            locale: "en",
            workspaceId: wsId,
          });

          const triggerA = HtmlLocator.role("combobox", {
            name: tr.t("WorkspaceSettings.members.roleOf", { name: memberA }),
          });
          const triggerB = HtmlLocator.role("combobox", {
            name: tr.t("WorkspaceSettings.members.roleOf", { name: memberB }),
          });

          yield* play.click(triggerA);
          yield* play.expect(triggerA).toHaveAttribute("aria-expanded", "true");
          yield* play.click(triggerB);
          yield* play.expect(triggerB).toHaveAttribute("aria-expanded", "true");

          // Stale close from Member A's select must not close Member B's open select.
          play.root.send({ _tag: "ClosedMemberRole", userId: memberA });
          yield* play.expect(triggerB).toHaveAttribute("aria-expanded", "true");

          play.root.send({ _tag: "ClosedMemberRole", userId: memberB });
          yield* play.expect(triggerB).toHaveAttribute("aria-expanded", "false");
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "renders French translations across automations, security, API keys, and partner settings",
    () =>
      Effect.gen(function* () {
        const fr = createTranslator("fr");
        const toasts: string[] = [];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          ShowToastCommand.toLayer(
            Effect.succeed(({ title }) =>
              Effect.sync(() => {
                toasts.push(title);
              }),
            ),
          ),
          PublishingUI.Shelf.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  ...emptyShelf,
                  feed: [feedId],
                  recyclingRule: [recyclingRuleId],
                }),
              }),
            ),
          ),
          PublishingUI.RecyclingCard.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Kept" as const,
                  anchorAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                  due: null,
                  ending: { count: null, until: null },
                  interval: { count: 7, unit: "days" as const },
                  lastDueAt: DateTime.makeUnsafe("2026-12-08T10:00:00Z"),
                  made: 3,
                  nextDueAt: DateTime.makeUnsafe("2026-12-15T10:00:00Z"),
                  queueId: null,
                  resumptions: 0,
                  sourcePostId: postId,
                  starter: { userId },
                  status: { _tag: "Active" as const },
                  timeZone: TimeZone.make("UTC"),
                  variants: [],
                  workspaceId: wsId,
                }),
              }),
            ),
          ),
          PublishingUI.StopRecycling.toLayer(Effect.succeed(unexpected)),
          PublishingUI.FeedCard.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Following" as const,
                  address: FeedAddress.make("https://journal.example.invalid/rss.xml"),
                  baseline: false,
                  etag: null,
                  failingSince: null,
                  lastFailure: null,
                  lastModified: null,
                  mode: { _tag: "Draft" as const },
                  nextReadAt: null,
                  pendingRead: null,
                  reads: 1,
                  seen: [],
                  since: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                  socialAccounts: [{ socialAccountId: accountId }],
                  starter: { userId },
                  status: { _tag: "Active" as const },
                  template: "{{title}}",
                  title: "Journal Exemple",
                  today: { day: "2026-12-08", made: 0 },
                  workspaceId: wsId,
                }),
              }),
            ),
          ),
          PublishingUI.RemoveFeed.toLayer(Effect.succeed(unexpected)),
          InboxUI.Automations.toLayer(
            Effect.succeed(() =>
              Effect.succeed([
                {
                  answersFrom: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                  automationId,
                  keywords: ["tarif"],
                  paused: true,
                  repliesToday: 0,
                  reply: "Merci pour votre question.",
                  scope: { _tag: "SocialAccount" as const, socialAccountId: accountId },
                  startedBy: userId,
                },
              ]),
            ),
          ),
          InboxUI.PauseAutomation.toLayer(Effect.succeed(unexpected)),
          InboxUI.ResumeAutomation.toLayer(Effect.succeed(unexpected)),
          InboxUI.StopAutomation.toLayer(Effect.succeed(unexpected)),
          AccessUI.Members.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  invitations: {},
                  members: { [userId]: "owner" as const },
                  name: "Atelier Nord",
                  slug: Slug.make("atelier-nord"),
                  twoStepRequired: false,
                }),
              }),
            ),
          ),
          AccessUI.RequireTwoStep.toLayer(Effect.succeed(unexpected)),
          AccessUI.Keys.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  keys: {
                    [partnerKeyId]: {
                      createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                      expiresAt: null,
                      makerId: userId,
                      name: "Clé CI",
                      permissions: ["post:read"],
                      revokedAt: null,
                      start: "peal_ci_",
                    },
                  },
                }),
              }),
            ),
          ),
          AccessUI.RevokeKey.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                commandId: "cmd-revoke-fr",
                commits: [],
                receipt: { stream: "access", version: 2 },
                reply: { revoked: true },
              }),
            ),
          ),
          AccessUI.Partnership.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Open" as const,
                  accentColor: null,
                  connectOrigin: null,
                  customers: {
                    [wsId]: {
                      addedAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                      externalId: null,
                      name: "Client Un",
                    },
                  },
                  logoUrl: null,
                  name: "Agence Nord",
                  returnOrigins: [],
                }),
              }),
            ),
          ),
          AccessUI.SelfService.toLayer(Effect.succeed(() => Effect.succeed({ canOpen: true }))),
          AccessUI.PartnerKeys.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  keys: {
                    [partnerKeyId]: {
                      createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                      expiresAt: null,
                      makerId: userId,
                      name: "Clé Partenaire",
                      permissions: ["post:read"],
                      revokedAt: DateTime.makeUnsafe("2026-12-02T10:00:00Z"),
                      scopes: ["workspaces:read" as const],
                      start: "peal_pk_",
                    },
                  },
                }),
              }),
            ),
          ),
          AccessUI.OpenPartner.toLayer(Effect.succeed(unexpected)),
          AccessUI.UpdatePartner.toLayer(Effect.succeed(unexpected)),
          AccessUI.ClosePartner.toLayer(Effect.succeed(unexpected)),
          AccessUI.RevokePartnerKey.toLayer(Effect.succeed(unexpected)),
        );

        yield* Effect.gen(function* () {
          const recycling = yield* HtmlPlay.make(RecyclingSettingsPage, {
            locale: "fr",
            workspaceId: wsId,
          });
          yield* recycling.expect(Locator.text(fr.t("Recycling.made", { made: 3 }))).toExist();
          yield* recycling
            .expect(HtmlLocator.role("button", { name: fr.t("Recycling.stop") }))
            .toExist();

          const comments = yield* HtmlPlay.make(CommentRulesSettingsPage, {
            locale: "fr",
            workspaceId: wsId,
          });
          yield* comments
            .expect(Locator.text(fr.t("CommentRules.status", { status: "paused" })))
            .toExist();
          yield* comments
            .expect(HtmlLocator.role("button", { name: fr.t("CommentRules.resume") }))
            .toExist();
          yield* comments
            .expect(HtmlLocator.role("button", { name: fr.t("CommentRules.stop") }))
            .toExist();

          const feeds = yield* HtmlPlay.make(FeedsSettingsPage, {
            locale: "fr",
            workspaceId: wsId,
          });
          yield* feeds
            .expect(HtmlLocator.role("button", { name: fr.t("Feeds.removeFeed") }))
            .toExist();

          const security = yield* HtmlPlay.make(SecuritySettingsPage, {
            locale: "fr",
            workspaceId: wsId,
          });
          yield* security
            .expect(
              HtmlLocator.role("button", {
                name: fr.t("TwoStep.requireToggle", { required: "false" }),
              }),
            )
            .toExist();

          const apiKeys = yield* HtmlPlay.make(ApiKeysSettingsPage, {
            locale: "fr",
            workspaceId: wsId,
          });
          yield* apiKeys
            .expect(HtmlLocator.placeholder(fr.t("WorkspaceSettings.apiKeys.namePlaceholder")))
            .toExist();
          yield* apiKeys
            .expect(
              Locator.text(
                `${fr.t("WorkspaceSettings.apiKeys.startsWith", { start: "peal_ci_" })} · ${fr.t("WorkspaceSettings.apiKeys.status", { status: "active" })}`,
              ),
            )
            .toExist();
          yield* apiKeys.click(
            HtmlLocator.role("button", {
              name: fr.t("WorkspaceSettings.apiKeys.revokeKey", { name: "Clé CI" }),
            }),
          );
          yield* apiKeys.click(
            HtmlLocator.role("button", { name: fr.t("WorkspaceSettings.apiKeys.revoke") }),
          );
          expect(toasts).toEqual([fr.t("WorkspaceSettings.apiKeys.revokedToast")]);

          const partner = yield* HtmlPlay.make(PartnerSettingsPage, {
            locale: "fr",
            workspaceId: wsId,
          });
          yield* partner
            .expect(Locator.text(fr.t("WorkspaceSettings.partner.activeBadge")))
            .toExist();
          yield* partner
            .expect(
              Locator.text(fr.t("WorkspaceSettings.partner.customerWorkspaces", { count: 1 })),
            )
            .toExist();
          yield* partner
            .expect(
              Locator.text(fr.t("WorkspaceSettings.partner.keyStatus", { status: "revoked" })),
            )
            .toExist();
          yield* partner
            .expect(HtmlLocator.placeholder(fr.t("WorkspaceSettings.partner.keyNamePlaceholder")))
            .toExist();
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );
});
