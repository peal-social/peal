import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Stream } from "effect";
import { Query, Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { AccountListed } from "peal-domain-ads/AdAccount/Accounts.query";
import { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import { AccountName } from "peal-domain-ads/AdAccount/ConnectAdAccount.command";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import type { SignInListed } from "peal-domain-ads/AdAccount/SignIns.view";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import type { BoostRow } from "peal-domain-ads/Boost/BoostIndex";
import type { CeilingState } from "peal-domain-ads/Ceiling/CeilingState";
import { Amount, Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { Month } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone as PublishingTimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AdsUI, PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { CurrentCalendarDayQuery } from "#app-context.ts";
import {
  CompleteAdsCallbackCommand,
  RemoveAdSignInCommand,
  StartAdSignInCommand,
  SubmitAdsChoiceCommand,
} from "#browser/storage-commands.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AdsPage } from "#pages/ads.ts";
import { AdsConnectCallbackPage } from "#pages/connect-callback.ts";
import { AppRoute } from "#routes.ts";

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const netAccountId = NetworkAccountId.make("meta:123456");
const adAccountId = AdAccountId.make(`${netAccountId}@${wsId}`);
const boostId = BoostId.make("bst_00000000000000000000000000000001");
const postId = PostId.make("pst_00000000000000000000000000000001");
const usd = Currency.make("USD");

const sampleAccountRow: AccountListed = {
  adAccountId,
  amountSpent: null,
  connected: true,
  connectionId: ConnectionId.make("conn_1"),
  currency: usd,
  name: AccountName.make("Maple Paid Media"),
  networkAccountId: netAccountId,
  readAt: null,
  spendCap: null,
  status: "active",
  timeZone: TimeZone.make("UTC"),
  workspaceId: wsId,
};

const sampleBoostRow: BoostRow = {
  adAccountId,
  boostId,
  committed: Amount.make(5000),
  currency: usd,
  endsAt: DateTime.makeUnsafe("2026-12-10T10:00:00Z"),
  postId,
  requestedAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
  startsAt: DateTime.makeUnsafe("2026-12-02T10:00:00Z"),
  status: "Active",
  workspaceId: wsId,
};

const unexpected = () => Effect.die(new Error("unexpected command call in test"));

const makeBaseAdsLayers = (options?: {
  readonly accounts?: readonly (typeof sampleAccountRow)[];
  readonly boosts?: readonly (typeof sampleBoostRow)[];
  readonly networks?: readonly {
    readonly mode: "off" | "read" | "spend";
    readonly network: "google" | "meta" | "tiktok";
    readonly spends: boolean;
  }[];
  readonly onDisconnect?: (commandId: string | undefined) => Effect.Effect<unknown, unknown>;
  readonly onStartSignIn?: (network: string) => void;
  readonly onStopBoost?: (commandId: string | undefined) => Effect.Effect<unknown, unknown>;
  /** Queries that never answer, as while they load. */
  readonly pending?: readonly ("accounts" | "boosts" | "networks" | "signIns")[];
  readonly signIns?: Readonly<Record<string, SignInListed>>;
  readonly spending?: CeilingState | null;
}) =>
  Layer.mergeAll(
    TestHost.layer(),
    Query.layer(),
    CurrentCalendarDayQuery.toLayer(
      Effect.succeed(() => Effect.succeed(CalendarDay.make("2026-12-08"))),
    ),
    AdsUI.Networks.toLayer(
      Effect.succeed(() =>
        options?.pending?.includes("networks") === true
          ? Effect.never
          : Effect.succeed(
              options?.networks ?? [
                { mode: "spend", network: "meta", spends: true },
                { mode: "read", network: "google", spends: false },
              ],
            ),
      ),
    ),
    AdsUI.SignIns.toLayer(
      Effect.succeed(() =>
        options?.pending?.includes("signIns") === true
          ? Stream.never
          : Stream.make({
              cursor: 1,
              state:
                options?.signIns === undefined
                  ? Option.none()
                  : Option.some({ signIns: options.signIns }),
            }),
      ),
    ),
    AdsUI.Accounts.toLayer(
      Effect.succeed(() =>
        options?.pending?.includes("accounts") === true
          ? Effect.never
          : Effect.succeed({
              cursor: null,
              entries: [...(options?.accounts ?? [sampleAccountRow])],
            }),
      ),
    ),
    AdsUI.AccountInsights.toLayer(
      Effect.succeed(() =>
        Effect.succeed({
          currency: usd,
          days: [],
          totals: {
            clicks: 0,
            impressions: 0,
            results: 0,
            spend: Amount.make(0),
          },
        }),
      ),
    ),
    AdsUI.Spending.toLayer(
      Effect.succeed(() =>
        Stream.make({
          cursor: 1,
          state:
            options?.spending === undefined || options.spending === null
              ? Option.none()
              : Option.some(options.spending),
        }),
      ),
    ),
    AdsUI.Details.toLayer(Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() }))),
    AdsUI.Campaigns.toLayer(Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] }))),
    AdsUI.CampaignInsights.toLayer(
      Effect.succeed(() =>
        Effect.succeed({
          campaigns: [],
          currency: usd,
        }),
      ),
    ),
    AdsUI.Boosts.toLayer(
      Effect.succeed(() =>
        options?.pending?.includes("boosts") === true
          ? Effect.never
          : Effect.succeed({
              cursor: null,
              entries: [...(options?.boosts ?? [sampleBoostRow])],
            }),
      ),
    ),
    AdsUI.DisconnectAdAccount.toLayer(
      Effect.succeed((args) =>
        options?.onDisconnect !== undefined
          ? (options.onDisconnect(args.commandId) as never)
          : Effect.succeed({
              commandId: args.commandId ?? "cmd-disc-1",
              commits: [],
              receipt: { stream: "ads", version: 1 },
              reply: undefined,
            }),
      ),
    ),
    AdsUI.StopBoost.toLayer(
      Effect.succeed((args) =>
        options?.onStopBoost !== undefined
          ? (options.onStopBoost(args.commandId) as never)
          : Effect.succeed({
              commandId: args.commandId ?? "cmd-stop-1",
              commits: [],
              receipt: { stream: "ads", version: 1 },
              reply: { status: "Active" as const, stopping: true },
            }),
      ),
    ),
    AdsUI.PauseBoost.toLayer(
      Effect.succeed((args) =>
        Effect.succeed({
          commandId: args.commandId ?? "cmd-pause-1",
          commits: [],
          receipt: { stream: "ads", version: 1 },
          reply: { pausing: true, status: "Active" as const },
        }),
      ),
    ),
    AdsUI.ResumeBoost.toLayer(
      Effect.succeed((args) =>
        Effect.succeed({
          commandId: args.commandId ?? "cmd-resume-1",
          commits: [],
          receipt: { stream: "ads", version: 1 },
          reply: { resuming: true, status: "Paused" as const },
        }),
      ),
    ),
    AdsUI.AllowSpending.toLayer(Effect.succeed(unexpected)),
    AdsUI.StopSpending.toLayer(Effect.succeed(unexpected)),
    AdsUI.RequestBoost.toLayer(Effect.succeed(unexpected)),
    PublishingUI.List.toLayer(Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] }))),
    PublishingUI.Details.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
    ),
    StartAdSignInCommand.toLayer(
      Effect.succeed(({ network }) => {
        options?.onStartSignIn?.(network);

        return Effect.succeed({
          _tag: "Failed" as const,
          message: "Simulated OAuth halt for test",
        });
      }),
    ),
    RemoveAdSignInCommand.toLayer(
      Effect.succeed(() => Effect.succeed({ _tag: "Removed" as const, adAccountIds: [] })),
    ),
    SocialAccountsUI.Roster.toLayer(
      Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
    ),
  );

describe("AdsPage & AdsConnectCallbackPage (disclosures, paid-only metrics, idempotent retries)", () => {
  it.effect(
    "gates Google Ads OAuth behind the mandatory Google Ads disclosure and surfaces read-only server notice",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const startedNetworks: string[] = [];

        const layers = makeBaseAdsLayers({
          accounts: [],
          boosts: [],
          networks: [{ mode: "read", network: "google", spends: false }],
          onStartSignIn: (network) => {
            startedNetworks.push(network);
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(AdsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          // With nobody signed in and no ad account, one page empty state
          // takes the sections' place: its heading, the billing disclosure
          // whole, and the read-only server notice when no enabled network
          // supports spend.
          const pageEmpty = Locator.attr("data-variant", "page");
          yield* play
            .expect(HtmlLocator.role("heading", { level: 2, name: tr.t("Ads.accounts.empty") }))
            .toExist();
          yield* play
            .expect(Locator.inside(pageEmpty, Locator.text(tr.t("Ads.page.description"))))
            .toExist();
          yield* play
            .expect(Locator.inside(pageEmpty, Locator.text(tr.t("Ads.page.readOnlyServer"))))
            .toExist();
          yield* play.expect(Locator.text(tr.t("Ads.connections.title"))).toBeAbsent();

          const connectGoogleLabel = tr.t("Ads.connections.connect", {
            network: tr.t("Ads.network", { network: "google" }),
            several: "true",
          });
          // While pageEmpty, the view bar hides so the page empty state holds the sole Connect button.
          yield* play.expect(Locator.attr("data-slot", "view-bar")).toBeAbsent();
          yield* play
            .expect(HtmlLocator.role("button", { name: connectGoogleLabel }))
            .toHaveCount(1);
          const connectGoogle = Locator.inside(
            pageEmpty,
            HtmlLocator.role("button", { name: connectGoogleLabel }),
          );
          const brandButtons = Locator.and(
            Locator.attr("data-slot", "button"),
            Locator.attr("data-variant", "brand"),
          );

          // When Meta is disabled, the first enabled offer (Google Ads) is promoted to brand.
          yield* play.expect(connectGoogle).toHaveAttribute("data-variant", "brand");
          yield* play.expect(brandButtons).toHaveCount(1);

          // Clicking Connect Google Ads opens the mandatory disclosure first without starting OAuth,
          // and keeps "Continue to Google" as the sole brand CTA while demoting background CTAs.
          yield* play.click(connectGoogle);
          expect(startedNetworks).toEqual([]);
          yield* play.expect(Locator.text(tr.t("Ads.google.title"))).toExist();
          yield* play.expect(Locator.text(tr.t("Ads.google.reads"))).toExist();
          yield* play.expect(Locator.text(tr.t("Ads.google.passkey"))).toExist();
          yield* play.expect(connectGoogle).toHaveAttribute("data-variant", "outline");
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("Ads.google.continue") }))
            .toHaveAttribute("data-variant", "brand");
          yield* play.expect(brandButtons).toHaveCount(1);

          // Cancelling dismisses the disclosure without starting OAuth and restores the primary brand CTA.
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Ads.google.cancel") }));
          yield* play.expect(Locator.text(tr.t("Ads.google.title"))).toBeAbsent();
          yield* play.expect(connectGoogle).toHaveAttribute("data-variant", "brand");
          expect(startedNetworks).toEqual([]);

          // Re-opening from the empty state CTA and continuing starts Google OAuth once.
          yield* play.click(connectGoogle);
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Ads.google.continue") }));
          expect(startedNetworks).toEqual(["google"]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the sections, with the billing disclosure and the read-only notice above them, once a sign-in or an ad account exists",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const readOnly = [{ mode: "read" as const, network: "meta" as const, spends: false }];
        const signedIn = {
          sin_1: {
            access: "working" as const,
            network: "meta" as const,
            signedInAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
            userId: UserId.make("usr_00000000000000000000000000000001"),
          },
        };
        const pageEmpty = Locator.attr("data-variant", "page");

        for (const layers of [
          // An ad account, nobody signed in.
          makeBaseAdsLayers({ boosts: [], networks: readOnly }),
          // A sign-in, no ad account yet.
          makeBaseAdsLayers({ accounts: [], boosts: [], networks: readOnly, signIns: signedIn }),
        ]) {
          yield* Effect.gen(function* () {
            const play = yield* HtmlPlay.make(AdsPage, { locale: "en", workspaceId: wsId });

            yield* play
              .expect(HtmlLocator.role("heading", { name: tr.t("Ads.connections.title") }))
              .toExist();
            yield* play.expect(pageEmpty).toBeAbsent();
            yield* play.expect(Locator.text(tr.t("Ads.page.description"))).toExist();
            yield* play
              .expect(Locator.inside(pageEmpty, Locator.text(tr.t("Ads.page.description"))))
              .toBeAbsent();
            yield* play.expect(Locator.text(tr.t("Ads.page.readOnlyServer"))).toExist();
            // View bar shows Connect buttons without duplicating the "Ad accounts" section heading.
            yield* play
              .expect(
                Locator.inside(
                  Locator.attr("data-slot", "view-bar"),
                  Locator.text(tr.t("Ads.accounts.title")),
                ),
              )
              .toBeAbsent();
          }).pipe(Effect.provide(layers), Effect.scoped);
        }
      }),
  );

  it.effect(
    "shows no page empty state and suppresses the view bar while networks, sign-ins, accounts, or boosts are still loading",
    () =>
      Effect.gen(function* () {
        const pageEmpty = Locator.attr("data-variant", "page");
        const viewBar = Locator.attr("data-slot", "view-bar");

        for (const pending of [["networks"], ["signIns"], ["accounts"], ["boosts"]] as const) {
          yield* Effect.gen(function* () {
            const play = yield* HtmlPlay.make(AdsPage, { locale: "en", workspaceId: wsId });

            yield* play.expect(pageEmpty).toBeAbsent();
            yield* play.expect(viewBar).toBeAbsent();
          }).pipe(
            Effect.provide(
              makeBaseAdsLayers({
                accounts: [],
                boosts: [],
                pending,
                signIns: {
                  sin_1: {
                    access: "working",
                    network: "meta",
                    signedInAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
                    userId: UserId.make("usr_00000000000000000000000000000001"),
                  },
                },
              }),
            ),
            Effect.scoped,
          );
        }
      }),
  );

  it.effect(
    "renders enabled AdAccountCard Boost a post as outline while Boosts section CTA is the sole brand button, and demotes it when Google disclosure opens",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const layers = makeBaseAdsLayers({
          spending: {
            commitments: [],
            spending: {
              _tag: "On",
              by: UserId.make("usr_00000000000000000000000000000001"),
              ceiling: { amount: Amount.make(10000), currency: usd },
              workspaceId: wsId,
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(AdsPage, { locale: "en", workspaceId: wsId });
          const brandButtons = Locator.and(
            Locator.attr("data-slot", "button"),
            Locator.attr("data-variant", "brand"),
          );
          const cardBoostButton = Locator.inside(
            Locator.attr("data-slot", "widget-card"),
            HtmlLocator.role("button", { name: tr.t("Ads.boost.open") }),
          );

          // With spendingEnabled: true, AdAccountCard renders its Boost a post button as outline,
          // while the Boosts section CTA is the sole brand CTA on the view.
          yield* play.expect(cardBoostButton).toHaveCount(1);
          yield* play.expect(cardBoostButton).toHaveAttribute("data-variant", "outline");
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("Ads.boost.open") }))
            .toHaveCount(2);
          yield* play.expect(brandButtons).toHaveCount(1);
          yield* play.expect(brandButtons).toHaveText(new RegExp(tr.t("Ads.boost.open"), "u"));

          // Opening the Google Ads disclosure from the view bar keeps Continue to Google as the
          // sole brand CTA and demotes the Boosts section CTA to outline.
          const connectGoogleLabel = tr.t("Ads.connections.connect", {
            network: tr.t("Ads.network", { network: "google" }),
            several: "true",
          });
          yield* play.click(HtmlLocator.role("button", { name: connectGoogleLabel }));
          yield* play.expect(brandButtons).toHaveCount(1);
          yield* play.expect(brandButtons).toHaveText(new RegExp(tr.t("Ads.google.continue"), "u"));
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps paid boost metrics strictly labeled and preserves exact commandId on Unknown disconnect retry",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const disconnectIds: Array<string | undefined> = [];
        let attempts = 0;

        const layers = makeBaseAdsLayers({
          onDisconnect: (commandId) => {
            disconnectIds.push(commandId);
            attempts += 1;

            if (attempts === 1) {
              return Effect.fail({
                _tag: "Unknown" as const,
                commandId: "cmd-ads-disc-99",
              });
            }

            return Effect.succeed({
              commandId: commandId ?? "cmd-ads-disc-99",
              commits: [],
              receipt: { stream: "ads", version: 2 },
              reply: undefined,
            });
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(AdsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          // Paid-only separation note is always shown with boosts section.
          yield* play.expect(Locator.text(tr.t("Ads.paid.note"))).toExist();
          yield* play.expect(Locator.text("Maple Paid Media")).toExist();

          // Open disconnect confirmation alertdialog, confirm, fail with Unknown, then Retry with same commandId.
          yield* play.click(
            HtmlLocator.role("button", {
              name: `${tr.t("Ads.accounts.disconnect")} Maple Paid Media`,
            }),
          );
          yield* play
            .expect(
              HtmlLocator.role("alertdialog", {
                name: tr.t("Ads.accounts.disconnectTitle", { name: "Maple Paid Media" }),
              }),
            )
            .toExist();

          const confirmBtn = Locator.inside(
            HtmlLocator.role("alertdialog"),
            HtmlLocator.role("button", { name: tr.t("Ads.accounts.disconnect") }),
          );
          yield* play.click(confirmBtn);

          // Unknown failure renders alert with Retry button preserving exact commandId.
          yield* play.expect(HtmlLocator.role("alert")).toExist();
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ChannelsPage.retry") }));

          expect(disconnectIds).toEqual([undefined, "cmd-ads-disc-99"]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "AdsConnectCallbackPage pre-selects connectable ad accounts, disables unsupported ones, and navigates to WorkspaceAds",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const submitted: Array<readonly string[]> = [];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/connect/ads/meta/callback?code=c1&state=s1" }),
          CompleteAdsCallbackCommand.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                _tag: "ListingLoaded" as const,
                accounts: [
                  {
                    connectable: true,
                    currency: "USD",
                    name: "Primary Meta Ads",
                    networkAccountId: "act_1",
                    status: "active" as const,
                    timeZone: "UTC",
                  },
                  {
                    connectable: false,
                    currency: "EUR",
                    name: "Unconfigured Timezone Ads",
                    networkAccountId: "act_2",
                    status: "active" as const,
                    timeZone: null,
                  },
                ],
                selection: "sel_1",
                workspaceId: wsId,
              }),
            ),
          ),
          SubmitAdsChoiceCommand.toLayer(
            Effect.succeed(({ picked, workspaceId }) => {
              submitted.push(picked);

              return Effect.succeed({
                _tag: "Connected" as const,
                workspaceId,
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(AdsConnectCallbackPage, {
            code: "c1",
            error: null,
            locale: "en",
            network: "meta",
            state: "s1",
          });

          // Connectable account is pre-selected; non-connectable account is disabled with badge.
          yield* play.expect(Locator.text("Primary Meta Ads")).toExist();
          yield* play
            .expect(Locator.text(tr.t("Ads.callback.unsupported", { reason: "timeZoneUnknown" })))
            .toExist();

          const submitBtn = HtmlLocator.role("button", {
            name: tr.t("Ads.callback.connectChosen", { count: 1 }),
          });
          yield* play.click(submitBtn);

          expect(submitted).toEqual([["act_1"]]);
          const router = yield* Router.Router;
          expect(router.location().url).toBe(`/${wsId}/ads`);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "renders ad accounts in uiWidgetCard with paid-only uiWidgetMetric totals and uses uiSelect (zero native selects) in BoostComposerDialog",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const socialAccountId = SocialAccountId.make("sa_00000000000000000000000000000001");
        const targetId = PostTargetId.make("tgt_00000000000000000000000000000001");
        const publishedPostId = PostId.make("pst_00000000000000000000000000000009");

        const base = makeBaseAdsLayers();
        const layers = Layer.mergeAll(
          base,
          AdsUI.AccountInsights.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                currency: usd,
                days: [
                  {
                    clicks: 42,
                    day: CalendarDay.make("2026-12-07"),
                    impressions: 1200,
                    results: 8,
                    spend: Amount.make(2500),
                  },
                ],
                totals: {
                  clicks: 42,
                  impressions: 1200,
                  results: 8,
                  spend: Amount.make(2500),
                },
              }),
            ),
          ),
          PublishingUI.List.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                cursor: null,
                entries: [
                  {
                    createdAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
                    firstLine: "Holiday launch post",
                    postId: publishedPostId,
                    queueId: null,
                    result: "published" as const,
                    scheduledAt: DateTime.makeUnsafe("2026-12-05T12:00:00Z"),
                    socialAccountIds: [socialAccountId],
                    status: "finished" as const,
                    tagIds: [],
                    workspaceId: wsId,
                  },
                ],
              }),
            ),
          ),
          PublishingUI.Details.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  _tag: "Created" as const,
                  approvedSubject: null,
                  authorId: null,
                  content: {
                    parts: [
                      {
                        delaySeconds: 0,
                        media: [],
                        text: "Holiday launch post",
                      },
                    ],
                  },
                  requests: 0,
                  revision: 1,
                  status: {
                    _tag: "Finished" as const,
                    finishedAt: DateTime.makeUnsafe("2026-12-05T12:01:00Z"),
                    month: Month.make("2026-12"),
                    result: "published" as const,
                    schedule: {
                      at: DateTime.makeUnsafe("2026-12-05T12:00:00Z"),
                      timeZone: PublishingTimeZone.make("UTC"),
                    },
                    startedAt: DateTime.makeUnsafe("2026-12-05T12:00:00Z"),
                  },
                  targets: [
                    {
                      calls: [],
                      dueAt: null,
                      liveParts: [
                        {
                          index: 0,
                          permalink: "https://example.invalid/p/1",
                          platformPostId: "ext_1",
                          publishedAt: DateTime.makeUnsafe("2026-12-05T12:00:00Z"),
                          round: 1,
                        },
                      ],
                      round: 1,
                      socialAccountId,
                      status: {
                        _tag: "Published" as const,
                        keptPrivate: false,
                        permalink: "https://example.invalid/p/1",
                        platformPostId: "ext_1",
                        publishedAt: DateTime.makeUnsafe("2026-12-05T12:00:00Z"),
                        thumbnailNotSet: false,
                      },
                      targetId,
                    },
                  ],
                  workspaceId: wsId,
                }),
              }),
            ),
          ),
          SocialAccountsUI.Roster.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  accounts: {
                    [socialAccountId]: {
                      avatarUrl: null,
                      connectedAt: null,
                      displayName: "Maple IG",
                      handle: "@maple",
                      label: null,
                      login: null,
                      platform: "instagram" as const,
                      reconnectNeeded: false,
                      status: "active" as const,
                      tokenExpiresAt: null,
                      tokenRenews: true,
                    },
                  },
                }),
              }),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(AdsPage, {
            locale: "en",
            workspaceId: wsId,
          });

          // Ad account renders in uiWidgetCard with 4 uiWidgetMetric tiles, strictly nested
          // heading outline (h2 Ad accounts -> h3 account name -> h4 Campaigns / Daily spend),
          // and paid-only separation.
          yield* play.expect(Locator.attr("data-slot", "widget-card")).toHaveCount(1);
          yield* play.expect(Locator.attr("data-slot", "widget-metric")).toHaveCount(4);
          yield* play
            .expect(HtmlLocator.role("heading", { level: 2, name: tr.t("Ads.accounts.title") }))
            .toExist();
          yield* play
            .expect(HtmlLocator.role("heading", { level: 3, name: "Maple Paid Media" }))
            .toExist();
          yield* play
            .expect(HtmlLocator.role("heading", { level: 4, name: tr.t("Ads.campaigns.title") }))
            .toExist();
          yield* play
            .expect(HtmlLocator.role("heading", { level: 4, name: tr.t("Ads.insights.title") }))
            .toExist();
          yield* play.expect(Locator.text(tr.t("Ads.paid.note"))).toExist();
          yield* play.expect(Locator.tag("select")).toBeAbsent();
          // View bar drops duplicate "Ad accounts" label, and only one brand CTA exists on the view.
          yield* play
            .expect(
              Locator.inside(
                Locator.attr("data-slot", "view-bar"),
                Locator.text(tr.t("Ads.accounts.title")),
              ),
            )
            .toBeAbsent();
          yield* play
            .expect(
              Locator.inside(
                Locator.attr("data-slot", "widget-card"),
                HtmlLocator.role("button", { name: tr.t("Ads.boost.open") }),
              ),
            )
            .toBeAbsent();

          // Open the Boost composer dialog and interact with all 3 uiSelect pickers.
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Ads.boost.open") }));
          const dialog = HtmlLocator.role("dialog");
          yield* play.expect(dialog).toExist();
          yield* play.expect(Locator.tag("select")).toBeAbsent();

          const accountSelect = HtmlLocator.role("combobox", { name: tr.t("Ads.boost.account") });
          const postSelect = HtmlLocator.role("combobox", {
            name: tr.t("Ads.boost.summary.post"),
          });

          // Pressing Escape while a uiSelect popup is open closes only the select popup
          // and keeps BoostComposerDialog open.
          yield* play.click(accountSelect);
          yield* play.expect(HtmlLocator.role("listbox")).toExist();
          yield* play.press("Escape");
          yield* play.expect(HtmlLocator.role("listbox")).toBeAbsent();
          yield* play.expect(accountSelect).toHaveAttribute("aria-expanded", "false");
          yield* play.expect(dialog).toExist();

          // Clicking Review with missing account and post marks both comboboxes invalid
          // and renders role="alert" validation messages.
          yield* play.click(HtmlLocator.role("button", { name: tr.t("Ads.boost.review") }));
          yield* play.expect(accountSelect).toHaveAttribute("aria-invalid", "true");
          yield* play.expect(postSelect).toHaveAttribute("aria-invalid", "true");
          yield* play.expect(Locator.inside(dialog, HtmlLocator.role("alert"))).toExist();

          yield* play.click(accountSelect);
          yield* play.click(HtmlLocator.role("option", { name: /Maple Paid Media/u }));

          yield* play.click(postSelect);
          yield* play.click(HtmlLocator.role("option", { name: /Maple IG/u }));

          const targetSelect = HtmlLocator.role("combobox", {
            name: tr.t("Ads.boost.summary.channel"),
          });
          yield* play.expect(targetSelect).toExist();
          yield* play.click(targetSelect);
          yield* play.click(HtmlLocator.role("option", { name: /Maple IG \(instagram\)/u }));
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );
});
