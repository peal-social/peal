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
  NotificationSettingsPage,
  ShortLinksSettingsPage,
} from "#pages/settings.ts";
import {
  CommentRulesSettingsPage,
  FeedsSettingsPage,
  RecyclingSettingsPage,
} from "#pages/settings/automations.ts";
import { MessagesSettingsPage } from "#pages/settings/messaging-ai.ts";
import { PartnerSettingsPage } from "#pages/settings/security.ts";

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
          yield* play.expect(Locator.text("3 made")).toExist();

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
    "PartnerSettingsPage shows Open Partner form even when Partnership stream is empty (Option.none) and revokes active partner keys",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const openCalls: Array<{ readonly name: string; readonly commandId: string | undefined }> =
          [];
        let openAttempts = 0;

        // Regression test: brand-new workspace emits Option.none() on Partnership view before first event.
        const freshLayers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          AccessUI.Partnership.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 0, state: Option.none() })),
          ),
          AccessUI.PartnerKeys.toLayer(
            Effect.succeed(() => Stream.make({ cursor: 0, state: Option.none() })),
          ),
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

          yield* play.type(HtmlLocator.label("Partner display name"), "Maple Agency");
          yield* play.submit(Locator.tag("form"));
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(openCalls).toEqual([
            { commandId: undefined, name: "Maple Agency" },
            { commandId: "cmd-open-partner-44", name: "Maple Agency" },
          ]);
        }).pipe(Effect.provide(freshLayers));

        // Open partner with an active partner key can revoke that key.
        const revokedKeyIds: string[] = [];
        const openLayers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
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
                      permissions: [],
                      revokedAt: null,
                      scopes: [],
                      start: "peal_pk_syn",
                    },
                  },
                }),
              }),
            ),
          ),
          AccessUI.OpenPartner.toLayer(Effect.succeed(unexpected)),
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

          yield* play.expect(Locator.text("Maple Agency")).toExist();
          yield* play.expect(Locator.text("Partner Deploy Key (peal_pk_syn…)")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: "Revoke" }));
          expect(revokedKeyIds).toEqual([partnerKeyId]);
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

        yield* play.change(HtmlLocator.label(tr.t("AccountSettings.language.label")), "fr");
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
});
