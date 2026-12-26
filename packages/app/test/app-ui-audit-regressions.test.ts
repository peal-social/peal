import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import {
  isTikTokAdsConfigured,
  OAuthProvidersResponseSchema,
} from "../src/api/PealBackendClient.ts";
import { App } from "../src/App.ts";
import {
  AppMessage,
  mapPublicReviewPayload,
  parseConnectedFromLocationSearch,
} from "../src/app/handlers/shared.ts";
import {
  formatDurationLabel,
  formatMediaDimensions,
  probeMediaFileMetadata,
} from "../src/app/MediaProbe.ts";
import { AdsView } from "../src/features/ads/AdsView.ts";
import { AnalyticsView, buildOrganicCsv } from "../src/features/analytics/AnalyticsView.ts";
import { AuthScreenView } from "../src/features/auth/AuthViews.ts";
import {
  evaluateComposerDraft,
  makeDefaultComposerDraft,
} from "../src/features/composer/ComposerView.ts";
import { OverviewView } from "../src/features/overview/OverviewView.ts";
import { PublishView } from "../src/features/publish/PublishView.ts";
import { ClientConnectView } from "../src/features/review/ClientConnectView.ts";
import { ExternalReviewView } from "../src/features/review/ExternalReviewView.ts";
import {
  AccountGeneralSettingsView,
  formatSessionDeviceLabel,
} from "../src/features/settings/AccountSettingsViews.ts";
import { DeveloperLogsSettingsView } from "../src/features/settings/DeveloperSettingsViews.ts";
import { WorkspaceMembersSettingsView } from "../src/features/settings/WorkspaceSettingsViews.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const ProbeMessage = UiSchema.TaggedEnum({
  ClosedComposer: {},
  Noop: {},
});

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_test", "ws_test"),
  );

describe("PR-13 audit regressions: live analytics/ads, currency/caps, media probe, dialog, review & display", () => {
  it.effect(
    "hides fabricated live charts, labels organic video views accurately, and omits fake campaign daily budget/status",
    () =>
      Effect.gen(function* () {
        const LiveAnalyticsProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "LiveAnalyticsProbe",
        }).make({
          init: ($) => $.set(null),
          update: {
            ClosedComposer: ($) => $.model,

            Noop: ($) => $.model,
          },
          view: (h) =>
            AnalyticsView(h, {
              activeMetric: "views",
              chartRange: "14d",
              csvCopied: false,
              csvPreviewOpen: true,
              hoveredChartIndex: null,
              isDemoMode: false,
              metrics: [
                {
                  comments: 12,
                  impressions: 9_400,
                  likes: 340,
                  origin: "peal",
                  platform: "youtube",
                  postId: "post_yt_1",
                  postTitle: "Live Product Demo",
                  publishedDate: "Synced",
                  shares: 18,
                  views: 4_250,
                },
              ],
              onCopyCsv: ProbeMessage.Noop(),
              onHoverChartPoint: () => ProbeMessage.Noop(),
              onSelectChartRange: () => ProbeMessage.Noop(),
              onSelectMetric: () => ProbeMessage.Noop(),
              onSelectOriginFilter: () => ProbeMessage.Noop(),
              onToggleCsvPreview: ProbeMessage.Noop(),
              originFilter: "all",
            }),
        });

        const liveAnalyticsHtml = (yield* HtmlServer.renderToHtml(LiveAnalyticsProbe, {})).html;
        assert.include(liveAnalyticsHtml, "Views");
        assert.include(liveAnalyticsHtml, "Video views");
        assert.notInclude(liveAnalyticsHtml, "Outbound clicks");
        assert.notInclude(liveAnalyticsHtml, 'aria-label="Chart time range"');
        assert.notInclude(liveAnalyticsHtml, 'role="img"');
        assert.notInclude(liveAnalyticsHtml, "organic-views-grad-primary");
        assert.include(
          liveAnalyticsHtml,
          "post_id,title,platform,origin,published_date,impressions,likes,comments,shares,views",
        );

        const csv = buildOrganicCsv([
          {
            comments: 1,
            impressions: 100,
            likes: 5,
            origin: "peal",
            platform: "tiktok",
            postId: "p1",
            postTitle: "Clip",
            publishedDate: "Synced",
            shares: 2,
            views: 88,
          },
        ]);
        assert.isTrue(
          csv.startsWith(
            "post_id,title,platform,origin,published_date,impressions,likes,comments,shares,views\n",
          ),
        );

        const LiveAdsProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "LiveAdsProbe",
        }).make({
          init: ($) => $.set(null),
          update: {
            ClosedComposer: ($) => $.model,

            Noop: ($) => $.model,
          },
          view: (h) =>
            AdsView(h, {
              accounts: [
                {
                  currency: "JPY",
                  currentMonthSpendCents: 5000,
                  dailyBudgetCapCents: 2000,
                  id: "ad_jp",
                  monthlySpendCeilingCents: 50_000,
                  name: "Tokyo TikTok Ads",
                  network: "tiktok",
                  status: "connectedReadOnly",
                },
                {
                  currency: "EUR",
                  currentMonthSpendCents: 45_000,
                  dailyBudgetCapCents: 4950,
                  id: "ad_eu",
                  monthlySpendCeilingCents: 100_000,
                  name: "Berlin Meta Ads",
                  network: "meta",
                  status: "writesApproved",
                },
                {
                  currency: "KWD",
                  currentMonthSpendCents: 1250,
                  dailyBudgetCapCents: 500,
                  id: "ad_kw",
                  monthlySpendCeilingCents: 10_000,
                  name: "Kuwait X Ads",
                  network: "x",
                  status: "connectedReadOnly",
                },
              ],
              activeMetric: "spend",
              activeTab: "overview",
              boostPost: null,
              campaigns: [
                {
                  adAccountId: "ad_jp",
                  attributionWindow: "7d_click",
                  clicks: 240,
                  conversionAction: "signup",
                  conversions: 12,
                  currency: "JPY",
                  dailyBudgetCents: null,
                  id: "cmp_jp",
                  impressions: 15_000,
                  linkedPostId: null,
                  name: "Japan Launch",
                  network: "tiktok",
                  spendCents: 5000,
                  status: null,
                },
                {
                  adAccountId: "ad_eu",
                  attributionWindow: "7d_click",
                  clicks: 310,
                  conversionAction: "demo",
                  conversions: 19,
                  currency: "EUR",
                  dailyBudgetCents: null,
                  id: "cmp_eu",
                  impressions: 22_000,
                  linkedPostId: null,
                  name: "DACH Launch",
                  network: "meta",
                  spendCents: 45_000,
                  status: null,
                },
                {
                  adAccountId: "ad_kw",
                  attributionWindow: "7d_click",
                  clicks: 45,
                  conversionAction: "lead",
                  conversions: 3,
                  currency: "KWD",
                  dailyBudgetCents: null,
                  id: "cmp_kw",
                  impressions: 3_000,
                  linkedPostId: null,
                  name: "Gulf Launch",
                  network: "x",
                  spendCents: 1250,
                  status: null,
                },
              ],
              chartRange: "14d",
              hoveredChartIndex: null,
              isDemoMode: false,
              onApproveProposal: () => ProbeMessage.Noop(),
              onCreateBoostProposal: () => ProbeMessage.Noop(),
              onDismissBoostPrompt: ProbeMessage.Noop(),
              onHoverChartPoint: () => ProbeMessage.Noop(),
              onRejectProposal: () => ProbeMessage.Noop(),
              onRollbackProposal: () => ProbeMessage.Noop(),
              onSelectChartRange: () => ProbeMessage.Noop(),
              onSelectMetric: () => ProbeMessage.Noop(),
              onSelectTab: () => ProbeMessage.Noop(),
              onToggleAccountWrites: () => ProbeMessage.Noop(),
              proposals: [],
            }),
        });

        const liveAdsHtml = (yield* HtmlServer.renderToHtml(LiveAdsProbe, {})).html;
        // No fabricated chart or range buttons in live mode
        assert.notInclude(liveAdsHtml, 'aria-label="Chart time range"');
        assert.notInclude(liveAdsHtml, "paid-spend-grad-primary");
        // No fabricated Daily budget or Active status when backed by null
        assert.notInclude(liveAdsHtml, "Daily budget");
        assert.notInclude(liveAdsHtml, ">Active<");
        // Native currency formatting and non-summing mixed-currency total
        assert.include(liveAdsHtml, "¥5,000");
        assert.include(liveAdsHtml, "€450");
        assert.include(liveAdsHtml, "KWD 1.250");
        assert.include(liveAdsHtml, "¥5,000 · €450 · KWD 1.250");
        assert.notInclude(liveAdsHtml, "$50");
        assert.include(liveAdsHtml, "3 currencies");
      }),
  );

  it.effect(
    "preserves fractional ad caps ($49.50) without rounding to whole dollars when saving monthly ceiling",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const northstar = snapshot.workspaces[0];
        assert.isDefined(northstar);
        const firstAccount = northstar.adAccounts[0];
        assert.isDefined(firstAccount);

        // Hydrate workspace directly with $49.50 daily cap and a JPY account so adDailyCapDrafts is empty!
        const fractionalWs = {
          ...northstar,
          adAccounts: [
            ...northstar.adAccounts.map((acct) =>
              acct.id === firstAccount.id
                ? {
                    ...acct,
                    dailyBudgetCapCents: 4950,
                    monthlySpendCeilingCents: 100_000,
                  }
                : acct,
            ),
            {
              currency: "JPY",
              currentMonthSpendCents: 2000,
              dailyBudgetCapCents: 5000,
              id: "ad_jpy_northstar",
              monthlySpendCeilingCents: 50_000,
              name: "Northstar Japan Ads",
              network: "tiktok" as const,
              status: "writesApproved" as const,
            },
          ],
        };
        const story = yield* Story.make(App, {
          route: AppRoute.Ads({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/ads")));

        story.loaded("persistedWorkspace", snapshot);
        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "usr_fractional",
            workspaces: [fractionalWs],
          }),
        );

        // Editing ONLY monthly ceiling and saving must NOT round $49.50 daily cap to $50!
        story.send(
          AppMessage.ChangedAdAccountMonthlyCeiling({
            accountId: firstAccount.id,
            dollars: "1200.50",
          }),
        );
        story.send(AppMessage.SavedAdAccountCaps({ accountId: firstAccount.id }));

        const updatedUsd = story.model.snapshot.workspaces[0]?.adAccounts.find(
          (acct) => acct.id === firstAccount.id,
        );
        assert.strictEqual(updatedUsd?.dailyBudgetCapCents, 4950);
        assert.strictEqual(updatedUsd?.monthlySpendCeilingCents, 120_050);

        // Zero-decimal JPY account preserves exact integer yen units (5000 -> 5000, not 500000!)
        story.send(
          AppMessage.ChangedAdAccountMonthlyCeiling({
            accountId: "ad_jpy_northstar",
            dollars: "60000",
          }),
        );
        story.send(AppMessage.SavedAdAccountCaps({ accountId: "ad_jpy_northstar" }));
        const updatedJpy = story.model.snapshot.workspaces[0]?.adAccounts.find(
          (acct) => acct.id === "ad_jpy_northstar",
        );
        assert.strictEqual(updatedJpy?.dailyBudgetCapCents, 5000);
        assert.strictEqual(updatedJpy?.monthlySpendCeilingCents, 60_000);

        // Also verify AdsView renders exact 49.5 (not rounded 50) in the cap input
        const CapsInputProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "CapsInputProbe",
        }).make({
          init: ($) => $.set(null),
          update: {
            ClosedComposer: ($) => $.model,

            Noop: ($) => $.model,
          },
          view: (h) =>
            AdsView(h, {
              accounts: fractionalWs.adAccounts,
              activeMetric: "spend",
              activeTab: "accounts",
              boostPost: null,
              campaigns: [],
              chartRange: "14d",
              hoveredChartIndex: null,
              onApproveProposal: () => ProbeMessage.Noop(),
              onChangeAccountDailyCap: () => ProbeMessage.Noop(),
              onChangeAccountMonthlyCeiling: () => ProbeMessage.Noop(),
              onCreateBoostProposal: () => ProbeMessage.Noop(),
              onDismissBoostPrompt: ProbeMessage.Noop(),
              onHoverChartPoint: () => ProbeMessage.Noop(),
              onRejectProposal: () => ProbeMessage.Noop(),
              onRollbackProposal: () => ProbeMessage.Noop(),
              onSaveAccountCaps: () => ProbeMessage.Noop(),
              onSelectChartRange: () => ProbeMessage.Noop(),
              onSelectMetric: () => ProbeMessage.Noop(),
              onSelectTab: () => ProbeMessage.Noop(),
              onToggleAccountWrites: () => ProbeMessage.Noop(),
              proposals: [],
            }),
        });
        const scene = yield* HtmlScene.make(CapsInputProbe, {});
        scene.expect(Locator.attr("id", `ad-daily-cap-${firstAccount.id}`)).toHaveValue("49.5");
        scene.expect(Locator.attr("id", "ad-daily-cap-ad_jpy_northstar")).toHaveValue("5000");
      }),
  );

  it("probes real image and video metadata cleanly and catches oversized video in Composer validation", async () => {
    assert.strictEqual(formatMediaDimensions(1920, 1080), "1920×1080 (16:9)");
    assert.strictEqual(formatMediaDimensions(320, 240), "320×240 (4:3)");
    assert.strictEqual(formatMediaDimensions(null, null), "Original");
    assert.strictEqual(formatDurationLabel(42_000), "0:42");
    assert.strictEqual(formatDurationLabel(125_000), "2:05");
    assert.isNull(formatDurationLabel(null));

    // 1. Image probe via createImageBitmap
    const origCreateImageBitmap = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
    let closedBitmap = false;
    Object.defineProperty(globalThis, "createImageBitmap", {
      configurable: true,
      value: () =>
        Promise.resolve({
          close: () => {
            closedBitmap = true;
          },
          height: 240,
          width: 320,
        }),
      writable: true,
    });
    try {
      const probedImg = await probeMediaFileMetadata(new Blob(["img"]), "image/jpeg");
      assert.deepStrictEqual(probedImg, { durationMs: null, height: 240, width: 320 });
      assert.isTrue(closedBitmap);
    } finally {
      if (origCreateImageBitmap !== undefined) {
        Object.defineProperty(globalThis, "createImageBitmap", origCreateImageBitmap);
      } else {
        Object.defineProperty(globalThis, "createImageBitmap", {
          configurable: true,
          value: undefined,
          writable: true,
        });
      }
    }

    // 2. Video probe via HTMLVideoElement loadedmetadata
    const origDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    const origCreateUrlDesc = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const origRevokeUrlDesc = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    let revokedUrl = "";
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: () => "blob:mock-video",
      writable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: (url: string) => {
        revokedUrl = url;
      },
      writable: true,
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        createElement: (tag: string) => {
          assert.strictEqual(tag, "video");
          const fakeVideo = {
            duration: 605,
            load: () => undefined,
            muted: false,
            onerror: null as (() => void) | null,
            onloadedmetadata: null as (() => void) | null,
            playsInline: false,
            preload: "",
            removeAttribute: () => undefined,
            set src(_value: string) {
              queueMicrotask(() => fakeVideo.onloadedmetadata?.());
            },
            videoHeight: 720,
            videoWidth: 1280,
          };

          return fakeVideo;
        },
      },
      writable: true,
    });
    try {
      const probedVid = await probeMediaFileMetadata(new Blob(["vid"]), "video/mp4");
      assert.deepStrictEqual(probedVid, { durationMs: 605_000, height: 720, width: 1280 });
      assert.strictEqual(revokedUrl, "blob:mock-video");

      // Rejects non-blob URLs or URLs containing HTML metacharacters without assigning video.src
      revokedUrl = "";
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        value: () => "https://evil.example/video.mp4",
        writable: true,
      });
      const rejectedProtocol = await probeMediaFileMetadata(new Blob(["vid"]), "video/mp4");
      assert.deepStrictEqual(rejectedProtocol, { durationMs: null, height: null, width: null });
      assert.strictEqual(revokedUrl, "https://evil.example/video.mp4");

      revokedUrl = "";
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        value: () => "blob:https://peal.test/<script>",
        writable: true,
      });
      const rejectedHtml = await probeMediaFileMetadata(new Blob(["vid"]), "video/mp4");
      assert.deepStrictEqual(rejectedHtml, { durationMs: null, height: null, width: null });
      assert.strictEqual(revokedUrl, "blob:https://peal.test/<script>");
    } finally {
      if (origCreateUrlDesc !== undefined) {
        Object.defineProperty(URL, "createObjectURL", origCreateUrlDesc);
      }
      if (origRevokeUrlDesc !== undefined) {
        Object.defineProperty(URL, "revokeObjectURL", origRevokeUrlDesc);
      }
      if (origDocument !== undefined) {
        Object.defineProperty(globalThis, "document", origDocument);
      } else {
        const globals: { document?: Document } = globalThis;
        delete globals.document;
      }
    }

    // 3. Composer pre-publish validation rejects an over-duration video (e.g. 605s on X, max 140s)
    const snapshot = makeInitialWorkspaceSnapshot();
    const northstar = snapshot.workspaces[0];
    assert.isDefined(northstar);
    const overlongVideo = {
      altText: "Long demo",
      byteSize: 12_000_000,
      contentType: "video/mp4" as const,
      dimensions: formatMediaDimensions(1280, 720),
      durationLabel: formatDurationLabel(605_000),
      durationMs: 605_000,
      filename: "long-demo.mp4",
      height: 720,
      id: "med_long_1",
      width: 1280,
      zeroRecompression: true,
    };
    const draft = {
      ...makeDefaultComposerDraft(northstar.connections),
      mediaIds: [overlongVideo.id],
      platforms: ["x" as const],
      text: "Check out our walkthrough",
    };
    const evaluation = evaluateComposerDraft(draft, [overlongVideo], true, northstar.connections);
    assert.isTrue(evaluation.hasBlockingIssues);
  });

  it.live(
    "renders PublishView composer drawer on effect/ui/kit Dialog with modal semantics and closes via close button",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const northstar = snapshot.workspaces[0];
        assert.isDefined(northstar);

        const DrawerHarness = Html.component({
          message: ProbeMessage,
          model: Schema.Struct({ open: Schema.Boolean }),
          name: "ComposerDrawerDialogHarness",
        }).make({
          init: () => ({ open: true }),
          update: {
            ClosedComposer: ($) => $.evolve({ open: false }),

            Noop: ($) => $.model,
          },
          view: (h, model) =>
            PublishView(h, {
              activeFilterCategory: null,
              calendarRange: "week",
              composer: {
                connections: northstar.connections,
                draft: makeDefaultComposerDraft(northstar.connections),
                mediaAssets: northstar.mediaAssets,
                onChangeFirstComment: () => ProbeMessage.Noop(),
                onChangeInstagramFormat: () => ProbeMessage.Noop(),
                onChangeScheduledAt: () => ProbeMessage.Noop(),
                onChangeText: () => ProbeMessage.Noop(),
                onChangeThreadFollowUp: () => ProbeMessage.Noop(),
                onChangeTiktokMode: () => ProbeMessage.Noop(),
                onChangeTitle: () => ProbeMessage.Noop(),
                onChangeXOverride: () => ProbeMessage.Noop(),
                onMoveXLinkToReply: ProbeMessage.Noop(),
                onRemoveXLinksForCloud: ProbeMessage.Noop(),
                onSaveDraft: ProbeMessage.Noop(),
                onSchedulePost: ProbeMessage.Noop(),
                onSelectPreviewPlatform: () => ProbeMessage.Noop(),
                onSubmitForReview: ProbeMessage.Noop(),
                onToggleMedia: () => ProbeMessage.Noop(),
                onTogglePlatform: () => ProbeMessage.Noop(),
                onToggleXLinkCapConfirmed: () => ProbeMessage.Noop(),
                previewPlatform: null,
                savedNotice: null,
                timeZone: northstar.timezone,
                xLinkPostsBlockedOnCloud: true,
              },
              composerOpen: model.open,
              density: "cards",
              displayProps: ["preview", "platforms"],
              filterQuery: "",
              onBackFilterCategory: ProbeMessage.Noop(),
              onBoostPost: () => ProbeMessage.Noop(),
              onChangeDensity: () => ProbeMessage.Noop(),
              onChangeFilterQuery: () => ProbeMessage.Noop(),
              onChangePlatformFilter: () => ProbeMessage.Noop(),
              onChangeSearchQuery: () => ProbeMessage.Noop(),
              onChangeSort: () => ProbeMessage.Noop(),
              onChangeStatusFilter: () => ProbeMessage.Noop(),
              onClearFilters: ProbeMessage.Noop(),
              onCloseComposer: ProbeMessage.ClosedComposer(),
              onCloseMenus: ProbeMessage.Noop(),
              onCreateForDate: () => ProbeMessage.Noop(),
              onCreatePost: ProbeMessage.Noop(),
              onDeletePost: () => ProbeMessage.Noop(),
              onDuplicatePost: () => ProbeMessage.Noop(),
              onOpenFilterCategory: () => ProbeMessage.Noop(),
              onOpenPost: () => ProbeMessage.Noop(),
              onResetDisplay: ProbeMessage.Noop(),
              onRetryFailedPost: () => ProbeMessage.Noop(),
              onSelectCalendarRange: () => ProbeMessage.Noop(),
              onSelectViewMode: () => ProbeMessage.Noop(),
              onToggleDisplayProp: () => ProbeMessage.Noop(),
              onToggleFilterBarMenu: () => ProbeMessage.Noop(),
              onToggleRowMenu: () => ProbeMessage.Noop(),
              onToggleShowPublished: () => ProbeMessage.Noop(),
              openFilterBarMenu: null,
              openRowMenuId: null,
              platformFilter: "all",
              posts: northstar.posts,
              searchQuery: "",
              showPublished: true,
              sort: "soonest",
              statusFilter: "all",
              timezone: northstar.timezone,
              viewMode: "list",
            }),
        });

        const { html } = yield* HtmlServer.renderToHtml(DrawerHarness, {});
        assert.include(html, 'role="dialog"');
        assert.include(html, 'aria-modal="true"');
        assert.include(html, 'popover="manual"');
        // Backdrop must NOT be a focusable <button>
        assert.notInclude(html, 'aria-label="Close composer"');

        const play = yield* HtmlPlay.make(DrawerHarness, {});
        yield* play.click(HtmlLocator.role("button", { name: "Close composer drawer" }));
        assert.isFalse(play.root.model()?.open);
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "preserves all thread parts and attached media previews in public client review payload and view",
    () =>
      Effect.gen(function* () {
        const mapped = mapPublicReviewPayload("tok_review_thread", {
          expiresAtIso: "2026-12-30T00:00:00Z",
          posts: [
            {
              media: [
                {
                  altText: "Launch hero diagram",
                  contentType: "image/png",
                  dimensions: "1920×1080 (16:9)",
                  fileName: "launch-hero.png",
                  id: "med_hero_1",
                  publicUrl: "https://cdn.peal.example/launch-hero.png",
                },
                {
                  altText: "Walkthrough clip",
                  contentType: "video/mp4",
                  fileName: "walkthrough.mp4",
                  id: "med_vid_2",
                  publicUrl: "https://cdn.peal.example/walkthrough.mp4",
                },
              ],
              partCount: 3,
              parts: [
                { mediaIds: ["med_hero_1"], text: "Part 1: Launching Peal v2" },
                { mediaIds: ["med_vid_2"], text: "Part 2: Watch the zero-recompression clip" },
                { mediaIds: ["med_unlisted_3"], text: "Part 3: Full benchmarks in our docs" },
              ],
              postId: "post_thread_1",
              previewText: "Part 1: Launching Peal v2",
              scheduledAt: "2026-12-22T15:00:00Z",
              status: "inReview",
              targetCount: 1,
              targets: [
                {
                  platform: "x",
                  socialAccountId: "sa_1",
                  targetId: "tgt_1",
                },
              ],
            },
          ],
          reviewBatchId: "rvb_thread_1",
          title: "Launch Week Batch",
          workspaceId: "ws_1",
        });

        assert.strictEqual(mapped.posts[0]?.parts?.length, 3);
        assert.deepStrictEqual(mapped.posts[0]?.parts?.[0]?.mediaIds, ["med_hero_1"]);
        assert.deepStrictEqual(mapped.posts[0]?.parts?.[1]?.mediaIds, ["med_vid_2"]);
        assert.strictEqual(
          mapped.posts[0]?.parts?.[2]?.text,
          "Part 3: Full benchmarks in our docs",
        );

        const ReviewProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ReviewPreviewProbe",
        }).make({
          init: ($) => $.set(null),
          update: {
            ClosedComposer: ($) => $.model,

            Noop: ($) => $.model,
          },
          view: (h) =>
            ExternalReviewView(h, {
              commentDrafts: {},
              decisions: [],
              onChangeComment: () => ProbeMessage.Noop(),
              onChangeReviewerName: () => ProbeMessage.Noop(),
              onRecordDecision: () => ProbeMessage.Noop(),
              postMediaById: {
                post_thread_1: mapped.posts[0]?.media ?? [],
              },
              postPartsById: {
                post_thread_1: mapped.posts[0]?.parts ?? [],
              },
              posts: [
                {
                  dayOfWeek: "Tue",
                  draftPreservedOnFailure: false,
                  failureReason: null,
                  firstComment: "",
                  id: "post_thread_1",
                  instagramFormat: "feed",
                  linkedAdCampaignId: null,
                  liveVerified: false,
                  liveVerifiedNote: null,
                  mediaIds: ["med_hero_1"],
                  platforms: ["x"],
                  scheduledAtLabel: "2026-12-22T15:00:00Z",
                  sortOrder: 1,
                  status: "inReview",
                  text: "Part 1: Launching Peal v2",
                  threadFollowUp: "",
                  tiktokMode: "directPost",
                  title: "Part 1: Launching Peal v2",
                  xOverrideText: "",
                },
              ],
              reviewerName: "Dana Sterling",
              token: "tok_review_thread",
              workspaceName: "Launch Week Batch",
            }),
        });

        const html = (yield* HtmlServer.renderToHtml(ReviewProbe, {})).html;
        assert.include(html, "Part 1: Launching Peal v2");
        assert.include(html, "Part 2: Watch the zero-recompression clip");
        assert.include(html, "Part 3: Full benchmarks in our docs");
        assert.include(html, "Self-reply · 2/3");
        assert.include(html, "Self-reply · 3/3");
        assert.include(html, 'src="https://cdn.peal.example/launch-hero.png"');
        assert.include(html, 'src="https://cdn.peal.example/walkthrough.mp4"');
        assert.include(html, "launch-hero.png");
        assert.include(html, "walkthrough.mp4");
        assert.include(html, "med_unlisted_3");
      }),
  );

  it.effect(
    "fixes Overview TikTok/X ad labels, >8 channel count, iPhone OS detection, and live avatar presets",
    () =>
      Effect.gen(function* () {
        // 1. iPhone/iPad UA maps to iOS (not macOS!)
        assert.strictEqual(
          formatSessionDeviceLabel(
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
          ),
          "Safari on iOS",
        );
        assert.strictEqual(
          formatSessionDeviceLabel(
            "Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
          ),
          "Safari on iOS",
        );
        assert.strictEqual(
          formatSessionDeviceLabel(
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
          ),
          "Safari on macOS",
        );

        // 2. Overview with 12 channels and Meta/Google/TikTok/X accounts in mixed currencies
        const baseWs = makeEmptyWorkspaceRecord({ id: "ws_live", name: "Acme", slug: "acme" });
        const ws = {
          ...baseWs,
          adAccounts: [
            {
              currency: "USD",
              currentMonthSpendCents: 10_000,
              dailyBudgetCapCents: 1000,
              id: "ad_meta",
              monthlySpendCeilingCents: 50_000,
              name: "Acme Meta",
              network: "meta" as const,
              status: "connectedReadOnly" as const,
            },
            {
              currency: "JPY",
              currentMonthSpendCents: 5000,
              dailyBudgetCapCents: 2000,
              id: "ad_tt",
              monthlySpendCeilingCents: 50_000,
              name: "Acme TikTok",
              network: "tiktok" as const,
              status: "connectedReadOnly" as const,
            },
            {
              currency: "EUR",
              currentMonthSpendCents: 25_000,
              dailyBudgetCapCents: 5000,
              id: "ad_x",
              monthlySpendCeilingCents: 100_000,
              name: "Acme X",
              network: "x" as const,
              status: "connectedReadOnly" as const,
            },
          ],
          connections: Array.from({ length: 12 }, (_, idx) => ({
            expiresInDays: 30,
            handle: `@acme_${String(idx)}`,
            health: "connected" as const,
            id: `conn_${String(idx)}`,
            name: `Acme Channel ${String(idx)}`,
            platform: "linkedin" as const,
            xAnalyticsOptIn: false,
          })),
        };

        const OverviewAndAccountProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "OverviewAndAccountProbe",
        }).make({
          init: ($) => $.set(null),
          update: {
            ClosedComposer: ($) => $.model,

            Noop: ($) => $.model,
          },
          view: (h) =>
            h.div.children(
              OverviewView(h, {
                onOpenAds: ProbeMessage.Noop(),
                onOpenAnalytics: ProbeMessage.Noop(),
                onOpenConnections: ProbeMessage.Noop(),
                onOpenPost: () => ProbeMessage.Noop(),
                onOpenPublish: ProbeMessage.Noop(),
                onOpenPublishQueue: ProbeMessage.Noop(),
                onOpenSecurity: ProbeMessage.Noop(),
                onRevokeReviewBatch: () => ProbeMessage.Noop(),
                workspace: ws,
              }),
              AccountGeneralSettingsView(h, {
                account: {
                  avatarInitials: "JD",
                  defaultWorkspaceSlug: "acme",
                  email: "jane.doe@acme.example",
                  githubConnected: false,
                  githubHandle: "",
                  googleConnected: true,
                  googleEmail: "jane.doe@acme.example",
                  id: "usr_jane",
                  mfaEnabled: false,
                  mfaRecoveryRemaining: 0,
                  name: "Jane Doe",
                  notifications: {
                    adProposals: true,
                    expiringTokens: true,
                    publishingFailures: true,
                    reviewDecisions: true,
                    weeklyDigest: false,
                  },
                  sessions: [],
                },
                accountDeleted: false,
                avatarDraft: "JD",
                avatarMenuOpen: true,
                copiedFieldId: null,
                defaultWorkspaceDraft: "acme",
                emailDraft: "jane.doe@acme.example",
                isDemoMode: false,
                nameDraft: "Jane Doe",
                onChangeAvatarDraft: () => ProbeMessage.Noop(),
                onChangeDefaultWorkspaceDraft: () => ProbeMessage.Noop(),
                onChangeEmailDraft: () => ProbeMessage.Noop(),
                onChangeNameDraft: () => ProbeMessage.Noop(),
                onCloseAvatarMenu: ProbeMessage.Noop(),
                onCopyUserId: ProbeMessage.Noop(),
                onOpenDeleteAccountModal: ProbeMessage.Noop(),
                onSaveAccountDefaultWorkspace: ProbeMessage.Noop(),
                onSaveAccountIdentity: ProbeMessage.Noop(),
                onSelectAvatarFile: () => ProbeMessage.Noop(),
                onToggleAvatarMenu: ProbeMessage.Noop(),
                workspaces: [ws],
              }),
            ),
        });

        const html = (yield* HtmlServer.renderToHtml(OverviewAndAccountProbe, {})).html;
        // 12 channels renders as 12, never 12/8
        assert.notInclude(html, "12/8");
        // TikTok and X ad accounts get proper labels (not "Google") and native currency totals
        assert.include(html, ">TikTok<");
        assert.include(html, ">X<");
        assert.notInclude(html, ">Google<");
        assert.include(html, "$100 · ¥5,000 · €250");
        // Live user avatar presets come from Jane Doe (JD/JA/J), never demo AR/PL/MC/NR
        assert.include(html, ">JD<");
        assert.notInclude(html, ">AR<");
        assert.notInclude(html, ">PL<");
        assert.notInclude(html, ">MC<");
        assert.notInclude(html, ">NR<");
      }),
  );

  it.effect(
    "shows Connect TikTok Ads in AdsView and ClientConnectView only when ads.tiktok.configured is true",
    () =>
      Effect.gen(function* () {
        const baseProviders = {
          ads: {
            google: { configured: true, developerTokenConfigured: false },
            meta: { configured: true, developerTokenConfigured: true },
          },
          social: {
            bluesky: { configured: true, mode: "app_password" },
            facebook: { configured: true, mode: "oauth2" },
            instagram: { configured: true, mode: "oauth2" },
            linkedin: { configured: true, mode: "oauth2" },
            threads: { configured: true, mode: "oauth2" },
            tiktok: { configured: true, mode: "oauth2" },
            x: { configured: true, mode: "oauth2" },
            youtube: { configured: true, mode: "oauth2" },
          },
        };

        // Older server response omitting ads.tiktok still decodes cleanly.
        const decodedWithoutTikTok = Schema.decodeSync(OAuthProvidersResponseSchema)(baseProviders);
        const decodedFalse = Schema.decodeSync(OAuthProvidersResponseSchema)({
          ...baseProviders,
          ads: {
            ...baseProviders.ads,
            tiktok: { configured: false, developerTokenConfigured: true },
          },
        });
        const decodedTrue = Schema.decodeSync(OAuthProvidersResponseSchema)({
          ...baseProviders,
          ads: {
            ...baseProviders.ads,
            tiktok: { configured: true, developerTokenConfigured: true },
          },
        });

        assert.isFalse(isTikTokAdsConfigured(null));
        assert.isFalse(isTikTokAdsConfigured(undefined));
        assert.isFalse(isTikTokAdsConfigured(decodedWithoutTikTok));
        assert.isFalse(isTikTokAdsConfigured(decodedFalse));
        assert.isTrue(isTikTokAdsConfigured(decodedTrue));

        const cases = [
          { expectVisible: false, label: "missing", providers: null },
          { expectVisible: false, label: "omitted", providers: decodedWithoutTikTok },
          { expectVisible: false, label: "false", providers: decodedFalse },
          { expectVisible: true, label: "true", providers: decodedTrue },
        ] as const;

        for (const testCase of cases) {
          const tiktokAdsConfigured = isTikTokAdsConfigured(testCase.providers);
          const ConnectAccountsProbe = Html.component({
            message: ProbeMessage,
            model: Schema.Null,
            name: `ConnectAccountsProbe_${testCase.label}`,
          }).make({
            init: ($) => $.set(null),
            update: {
              ClosedComposer: ($) => $.model,

              Noop: ($) => $.model,
            },
            view: (h) =>
              h.div.children(
                AdsView(h, {
                  accounts: [],
                  activeMetric: "spend",
                  activeTab: "accounts",
                  boostPost: null,
                  campaigns: [],
                  chartRange: "14d",
                  hoveredChartIndex: null,
                  isDemoMode: false,
                  onApproveProposal: () => ProbeMessage.Noop(),
                  onConnectAdNetwork: () => ProbeMessage.Noop(),
                  onCreateBoostProposal: () => ProbeMessage.Noop(),
                  onDismissBoostPrompt: ProbeMessage.Noop(),
                  onHoverChartPoint: () => ProbeMessage.Noop(),
                  onRejectProposal: () => ProbeMessage.Noop(),
                  onRollbackProposal: () => ProbeMessage.Noop(),
                  onSelectChartRange: () => ProbeMessage.Noop(),
                  onSelectMetric: () => ProbeMessage.Noop(),
                  onSelectTab: () => ProbeMessage.Noop(),
                  onToggleAccountWrites: () => ProbeMessage.Noop(),
                  proposals: [],
                  tiktokAdsConfigured,
                }),
                ClientConnectView(h, {
                  allowedAdNetworks: ["meta", "google", "tiktok"],
                  allowedPlatforms: [],
                  connectedAdNetworks: [],
                  connectedPlatforms: [],
                  oauthProviders: testCase.providers,
                  onConnectAdNetwork: () => ProbeMessage.Noop(),
                  onConnectPlatform: () => ProbeMessage.Noop(),
                  token: "tok_client_connect",
                  workspaceName: "Northstar",
                }),
              ),
          });

          const ConnectOverviewProbe = Html.component({
            message: ProbeMessage,
            model: Schema.Null,
            name: `ConnectOverviewProbe_${testCase.label}`,
          }).make({
            init: ($) => $.set(null),
            update: {
              ClosedComposer: ($) => $.model,

              Noop: ($) => $.model,
            },
            view: (h) =>
              AdsView(h, {
                accounts: [],
                activeMetric: "spend",
                activeTab: "overview",
                boostPost: null,
                campaigns: [],
                chartRange: "14d",
                hoveredChartIndex: null,
                isDemoMode: false,
                onApproveProposal: () => ProbeMessage.Noop(),
                onConnectAdNetwork: () => ProbeMessage.Noop(),
                onCreateBoostProposal: () => ProbeMessage.Noop(),
                onDismissBoostPrompt: ProbeMessage.Noop(),
                onHoverChartPoint: () => ProbeMessage.Noop(),
                onRejectProposal: () => ProbeMessage.Noop(),
                onRollbackProposal: () => ProbeMessage.Noop(),
                onSelectChartRange: () => ProbeMessage.Noop(),
                onSelectMetric: () => ProbeMessage.Noop(),
                onSelectTab: () => ProbeMessage.Noop(),
                onToggleAccountWrites: () => ProbeMessage.Noop(),
                proposals: [],
                tiktokAdsConfigured,
              }),
          });

          const accountsHtml = (yield* HtmlServer.renderToHtml(ConnectAccountsProbe, {})).html;
          const overviewHtml = (yield* HtmlServer.renderToHtml(ConnectOverviewProbe, {})).html;
          assert.include(accountsHtml, "Connect Meta Ads");
          assert.include(accountsHtml, "Connect Google Ads");
          assert.include(accountsHtml, "Meta Ads");
          assert.include(accountsHtml, "Google Ads");
          assert.include(overviewHtml, "Connect an ad account to view campaigns.");
          if (testCase.expectVisible) {
            assert.include(accountsHtml, "Connect TikTok Ads");
            assert.include(accountsHtml, "TikTok Ads");
            assert.include(overviewHtml, "Connect TikTok Ads");
          } else {
            assert.notInclude(accountsHtml, "Connect TikTok Ads");
            assert.notInclude(accountsHtml, "TikTok Ads");
            assert.notInclude(overviewHtml, "Connect TikTok Ads");
          }
        }
      }),
  );

  it.effect(
    "uses accountId prefix in parseConnectedFromLocationSearch to separate ad networks from social platforms",
    () =>
      Effect.sync(() => {
        const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
        const prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
        const setSearch = (search: string) => {
          Object.defineProperty(globalThis, "window", {
            configurable: true,
            value: { location: { search } },
            writable: true,
          });
        };

        try {
          setSearch("?connected=tiktok&accountId=ad_tiktok_abc123");
          assert.deepStrictEqual(parseConnectedFromLocationSearch(), {
            adNetworks: ["tiktok"],
            oauthError: null,
            platforms: [],
          });

          setSearch("?connected=tiktok&accountId=soc_tiktok_abc123");
          assert.deepStrictEqual(parseConnectedFromLocationSearch(), {
            adNetworks: [],
            oauthError: null,
            platforms: ["tiktok"],
          });

          setSearch("?connected=x&accountId=ad_x_abc123");
          assert.deepStrictEqual(parseConnectedFromLocationSearch(), {
            adNetworks: ["x"],
            oauthError: null,
            platforms: [],
          });

          setSearch("?connected=x&accountId=soc_x_abc123");
          assert.deepStrictEqual(parseConnectedFromLocationSearch(), {
            adNetworks: [],
            oauthError: null,
            platforms: ["x"],
          });
        } finally {
          if (hadWindow && prevWindowDescriptor !== undefined) {
            Object.defineProperty(globalThis, "window", prevWindowDescriptor);
          } else {
            const globals: { window?: Window } = globalThis;
            delete globals.window;
          }
        }
      }),
  );
});

describe("Webapp UX audit & live reproduction regressions", () => {
  it.effect(
    "rejects empty, negative, and daily > monthly ad spend caps with a warning toast instead of coercing to zero",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const northstar = snapshot.workspaces[0];
        assert.isDefined(northstar);
        const firstAccount = northstar.adAccounts[0];
        assert.isDefined(firstAccount);

        const seededWs = {
          ...northstar,
          adAccounts: northstar.adAccounts.map((acct) =>
            acct.id === firstAccount.id
              ? {
                  ...acct,
                  currency: "USD",
                  dailyBudgetCapCents: 4950,
                  monthlySpendCeilingCents: 100_000,
                }
              : acct,
          ),
        };

        const story = yield* Story.make(App, {
          route: AppRoute.Ads({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/ads")));

        story.loaded("persistedWorkspace", snapshot);
        story.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: story.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "usr_caps_validation",
            workspaces: [seededWs],
          }),
        );

        const invalidCases: readonly {
          readonly daily: string;
          readonly label: string;
          readonly monthly?: string;
        }[] = [
          { daily: "", label: "empty daily cap" },
          { daily: "-50", label: "negative daily cap" },
          { daily: "1500", label: "daily cap exceeding monthly ceiling", monthly: "1000" },
        ];

        for (const testCase of invalidCases) {
          const prevToastId = story.model.toasts.at(-1)?.id ?? null;

          story.send(
            AppMessage.ChangedAdAccountDailyCap({
              accountId: firstAccount.id,
              dollars: testCase.daily,
            }),
          );
          if (testCase.monthly !== undefined) {
            story.send(
              AppMessage.ChangedAdAccountMonthlyCeiling({
                accountId: firstAccount.id,
                dollars: testCase.monthly,
              }),
            );
          }
          story.send(AppMessage.SavedAdAccountCaps({ accountId: firstAccount.id }));

          const unchanged = story.model.snapshot.workspaces[0]?.adAccounts.find(
            (acct) => acct.id === firstAccount.id,
          );
          assert.strictEqual(
            unchanged?.dailyBudgetCapCents,
            4950,
            `${testCase.label}: daily cap must not coerce to 0 or overwrite`,
          );
          assert.strictEqual(
            unchanged?.monthlySpendCeilingCents,
            100_000,
            `${testCase.label}: monthly ceiling must remain unchanged`,
          );

          const latestToast = story.model.toasts.at(-1);
          assert.isDefined(latestToast, `${testCase.label}: should emit a toast`);
          assert.notStrictEqual(
            latestToast.id,
            prevToastId,
            `${testCase.label}: should append a fresh toast`,
          );
          assert.strictEqual(
            latestToast.tone,
            "warning",
            `${testCase.label}: toast should be a warning`,
          );
          assert.notStrictEqual(
            latestToast.title,
            "Ad spend caps updated",
            `${testCase.label}: must not report caps as updated`,
          );
        }
      }),
  );

  it.live(
    "shows a filtered empty state with Clear filter in AnalyticsView when metrics exist for another origin",
    () =>
      Effect.gen(function* () {
        const FilterMsg = UiSchema.TaggedEnum({
          ClearFilter: {},
          Noop: {},
        });
        const AnalyticsFilterHarness = Html.component({
          message: FilterMsg,
          model: Schema.Struct({
            originFilter: Schema.Literals(["all", "peal", "native"]),
          }),
          name: "AnalyticsFilterHarness",
        }).make({
          init: () => ({ originFilter: "native" as const }),
          update: {
            ClearFilter: ($) => $.evolve({ originFilter: "all" as const }),

            Noop: ($) => $.model,
          },
          view: (h, model) =>
            AnalyticsView(h, {
              activeMetric: "impressions",
              chartRange: "14d",
              csvCopied: false,
              csvPreviewOpen: false,
              hoveredChartIndex: null,
              isDemoMode: false,
              metrics: [
                {
                  comments: 6,
                  impressions: 2400,
                  likes: 120,
                  origin: "peal",
                  platform: "linkedin",
                  postId: "post_peal_only",
                  postTitle: "Peal Published Release Note",
                  publishedDate: "2026-12-20",
                  shares: 9,
                  views: 0,
                },
              ],
              onCopyCsv: FilterMsg.Noop(),
              onHoverChartPoint: () => FilterMsg.Noop(),
              onSelectChartRange: () => FilterMsg.Noop(),
              onSelectMetric: () => FilterMsg.Noop(),
              onSelectOriginFilter: () => FilterMsg.ClearFilter(),
              onToggleCsvPreview: FilterMsg.Noop(),
              originFilter: model.originFilter,
            }),
        });

        const { html } = yield* HtmlServer.renderToHtml(AnalyticsFilterHarness, {});
        assert.include(html, "No matching posts");
        assert.include(html, "Clear filter");
        assert.notInclude(html, "No analytics yet");

        const play = yield* HtmlPlay.make(AnalyticsFilterHarness, {});
        yield* play.click(HtmlLocator.role("button", { name: "Clear filter" }));
        assert.strictEqual(play.root.model()?.originFilter, "all");
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "blocks Ready status and disables Schedule and Send for review when TikTok creatorInfo disallows posting",
    () =>
      Effect.gen(function* () {
        const tiktokConnection = {
          expiresInDays: 30,
          handle: "@northstar",
          health: "connected" as const,
          id: "conn_tt_blocked",
          name: "Northstar TikTok",
          platform: "tiktok" as const,
          xAnalyticsOptIn: false,
        };
        const validVideo = {
          altText: "Launch teaser",
          byteSize: 4_000_000,
          contentType: "video/mp4" as const,
          dimensions: formatMediaDimensions(1080, 1920),
          durationLabel: formatDurationLabel(30_000),
          durationMs: 30_000,
          filename: "teaser.mp4",
          height: 1920,
          id: "med_tt_ok",
          width: 1080,
          zeroRecompression: true,
        };
        const draft = {
          ...makeDefaultComposerDraft([tiktokConnection], "UTC"),
          mediaIds: [validVideo.id],
          platforms: ["tiktok" as const],
          text: "Shipping the new release today.",
          tiktokMode: "directPost" as const,
          tiktokOptions: {
            privacyLevel: "PUBLIC_TO_EVERYONE" as const,
          },
        };
        const baseCreatorInfo = {
          commentDisabled: false,
          creatorNickname: "Northstar",
          creatorUsername: "northstar",
          duetDisabled: false,
          maxVideoPostDurationSec: 180,
          privacyLevelOptions: ["PUBLIC_TO_EVERYONE"],
          stitchDisabled: false,
        };
        const blockedReason = "Daily posting limit reached on TikTok.";

        // Sanity check: the same draft is valid when the creator can post.
        const allowedEval = evaluateComposerDraft(
          draft,
          [validVideo],
          false,
          [tiktokConnection],
          false,
          false,
          { ...baseCreatorInfo, canPost: true },
          { isLiveMode: true, tiktokCreatorInfoStatus: "loaded" },
        );
        assert.isFalse(allowedEval.hasBlockingIssues);

        const TikTokBlockedHarness = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "TikTokBlockedHarness",
        }).make({
          init: ($) => $.set(null),
          update: {
            ClosedComposer: ($) => $.model,

            Noop: ($) => $.model,
          },
          view: (h) =>
            PublishView(h, {
              activeFilterCategory: null,
              calendarRange: "week",
              composer: {
                connections: [tiktokConnection],
                draft,
                isLiveMode: true,
                mediaAssets: [validVideo],
                onChangeFirstComment: () => ProbeMessage.Noop(),
                onChangeInstagramFormat: () => ProbeMessage.Noop(),
                onChangeScheduledAt: () => ProbeMessage.Noop(),
                onChangeText: () => ProbeMessage.Noop(),
                onChangeThreadFollowUp: () => ProbeMessage.Noop(),
                onChangeTiktokMode: () => ProbeMessage.Noop(),
                onChangeTitle: () => ProbeMessage.Noop(),
                onChangeXOverride: () => ProbeMessage.Noop(),
                onMoveXLinkToReply: ProbeMessage.Noop(),
                onRemoveXLinksForCloud: ProbeMessage.Noop(),
                onSaveDraft: ProbeMessage.Noop(),
                onSchedulePost: ProbeMessage.Noop(),
                onSelectPreviewPlatform: () => ProbeMessage.Noop(),
                onSubmitForReview: ProbeMessage.Noop(),
                onToggleMedia: () => ProbeMessage.Noop(),
                onTogglePlatform: () => ProbeMessage.Noop(),
                onToggleXLinkCapConfirmed: () => ProbeMessage.Noop(),
                previewPlatform: "tiktok",
                savedNotice: null,
                tiktokCreatorInfo: {
                  ...baseCreatorInfo,
                  canPost: false,
                  cannotPostReason: blockedReason,
                },
                tiktokCreatorInfoStatus: "loaded",
                timeZone: "UTC",
                xLinkPostsBlockedOnCloud: false,
              },
              composerOpen: true,
              density: "cards",
              displayProps: ["preview", "platforms"],
              filterQuery: "",
              onBackFilterCategory: ProbeMessage.Noop(),
              onBoostPost: () => ProbeMessage.Noop(),
              onChangeDensity: () => ProbeMessage.Noop(),
              onChangeFilterQuery: () => ProbeMessage.Noop(),
              onChangePlatformFilter: () => ProbeMessage.Noop(),
              onChangeSearchQuery: () => ProbeMessage.Noop(),
              onChangeSort: () => ProbeMessage.Noop(),
              onChangeStatusFilter: () => ProbeMessage.Noop(),
              onClearFilters: ProbeMessage.Noop(),
              onCloseComposer: ProbeMessage.ClosedComposer(),
              onCloseMenus: ProbeMessage.Noop(),
              onCreateForDate: () => ProbeMessage.Noop(),
              onCreatePost: ProbeMessage.Noop(),
              onDeletePost: () => ProbeMessage.Noop(),
              onDuplicatePost: () => ProbeMessage.Noop(),
              onOpenFilterCategory: () => ProbeMessage.Noop(),
              onOpenPost: () => ProbeMessage.Noop(),
              onResetDisplay: ProbeMessage.Noop(),
              onRetryFailedPost: () => ProbeMessage.Noop(),
              onSelectCalendarRange: () => ProbeMessage.Noop(),
              onSelectViewMode: () => ProbeMessage.Noop(),
              onToggleDisplayProp: () => ProbeMessage.Noop(),
              onToggleFilterBarMenu: () => ProbeMessage.Noop(),
              onToggleRowMenu: () => ProbeMessage.Noop(),
              onToggleShowPublished: () => ProbeMessage.Noop(),
              openFilterBarMenu: null,
              openRowMenuId: null,
              platformFilter: "all",
              posts: [],
              searchQuery: "",
              showPublished: true,
              sort: "soonest",
              statusFilter: "all",
              timezone: "UTC",
              viewMode: "list",
            }),
        });

        const { html } = yield* HtmlServer.renderToHtml(TikTokBlockedHarness, {});
        assert.notInclude(html, ">Ready<");
        assert.include(html, blockedReason);

        const scene = yield* HtmlScene.make(TikTokBlockedHarness, {});
        scene
          .expect(HtmlLocator.role("button", { name: "Schedule" }))
          .toHaveAttribute("aria-disabled", "true");
        scene
          .expect(HtmlLocator.role("button", { name: "Send for review" }))
          .toHaveAttribute("aria-disabled", "true");
      }),
  );

  it.effect("always renders the password field on /login even when the email input is empty", () =>
    Effect.gen(function* () {
      const LoginHarness = Html.component({
        message: ProbeMessage,
        model: Schema.Null,
        name: "LoginPasswordAlwaysRenderedHarness",
      }).make({
        init: ($) => $.set(null),
        update: {
          ClosedComposer: ($) => $.model,

          Noop: ($) => $.model,
        },
        view: (h) =>
          AuthScreenView(h, {
            authEmail: "",
            authError: null,
            authName: "",
            authPassword: "",
            authSamlDomain: "",
            authSubmitting: false,
            githubEnabled: true,
            googleEnabled: true,
            mode: "login",
            onCancelTwoFactor: ProbeMessage.Noop(),
            onChangeEmail: () => ProbeMessage.Noop(),
            onChangeName: () => ProbeMessage.Noop(),
            onChangePassword: () => ProbeMessage.Noop(),
            onChangeSamlDomain: () => ProbeMessage.Noop(),
            onChangeTwoFactorCode: () => ProbeMessage.Noop(),
            onContinueDemo: ProbeMessage.Noop(),
            onNavigateMode: () => ProbeMessage.Noop(),
            onStartSocialAuth: () => ProbeMessage.Noop(),
            onSubmitEmailAuth: ProbeMessage.Noop(),
            onSubmitSamlSso: ProbeMessage.Noop(),
            onSubmitTwoFactor: ProbeMessage.Noop(),
            onToggleTwoFactorBackup: ProbeMessage.Noop(),
            onToggleTwoFactorTrustDevice: ProbeMessage.Noop(),
            twoFactorCode: "",
            twoFactorRequired: false,
            twoFactorTrustDevice: false,
            twoFactorUseBackup: false,
          }),
      });

      const scene = yield* HtmlScene.make(LoginHarness, {});
      scene.expect(Locator.attr("id", "auth-password")).toHaveAttribute("type", "password");
      scene
        .expect(Locator.attr("id", "auth-password"))
        .toHaveAttribute("autocomplete", "current-password");
    }),
  );

  it.effect(
    "disables Add slot and shows a duplicate slot hint when Mon 09:00 is already configured",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const northstar = snapshot.workspaces[0];
        assert.isDefined(northstar);

        const QueueDuplicateHarness = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "QueueDuplicateHarness",
        }).make({
          init: ($) => $.set(null),
          update: {
            ClosedComposer: ($) => $.model,

            Noop: ($) => $.model,
          },
          view: (h) =>
            PublishView(h, {
              activeFilterCategory: null,
              calendarRange: "week",
              composer: {
                connections: northstar.connections,
                draft: makeDefaultComposerDraft(northstar.connections),
                mediaAssets: northstar.mediaAssets,
                onChangeFirstComment: () => ProbeMessage.Noop(),
                onChangeInstagramFormat: () => ProbeMessage.Noop(),
                onChangeScheduledAt: () => ProbeMessage.Noop(),
                onChangeText: () => ProbeMessage.Noop(),
                onChangeThreadFollowUp: () => ProbeMessage.Noop(),
                onChangeTiktokMode: () => ProbeMessage.Noop(),
                onChangeTitle: () => ProbeMessage.Noop(),
                onChangeXOverride: () => ProbeMessage.Noop(),
                onMoveXLinkToReply: ProbeMessage.Noop(),
                onRemoveXLinksForCloud: ProbeMessage.Noop(),
                onSaveDraft: ProbeMessage.Noop(),
                onSchedulePost: ProbeMessage.Noop(),
                onSelectPreviewPlatform: () => ProbeMessage.Noop(),
                onSubmitForReview: ProbeMessage.Noop(),
                onToggleMedia: () => ProbeMessage.Noop(),
                onTogglePlatform: () => ProbeMessage.Noop(),
                onToggleXLinkCapConfirmed: () => ProbeMessage.Noop(),
                previewPlatform: null,
                savedNotice: null,
                timeZone: northstar.timezone,
                xLinkPostsBlockedOnCloud: true,
              },
              composerOpen: false,
              density: "cards",
              displayProps: ["preview", "platforms"],
              filterQuery: "",
              onAddQueueSlot: ProbeMessage.Noop(),
              onBackFilterCategory: ProbeMessage.Noop(),
              onBoostPost: () => ProbeMessage.Noop(),
              onChangeDensity: () => ProbeMessage.Noop(),
              onChangeFilterQuery: () => ProbeMessage.Noop(),
              onChangePlatformFilter: () => ProbeMessage.Noop(),
              onChangeQueueSlotDay: () => ProbeMessage.Noop(),
              onChangeQueueSlotTime: () => ProbeMessage.Noop(),
              onChangeSearchQuery: () => ProbeMessage.Noop(),
              onChangeSort: () => ProbeMessage.Noop(),
              onChangeStatusFilter: () => ProbeMessage.Noop(),
              onClearFilters: ProbeMessage.Noop(),
              onCloseComposer: ProbeMessage.ClosedComposer(),
              onCloseMenus: ProbeMessage.Noop(),
              onCreateForDate: () => ProbeMessage.Noop(),
              onCreatePost: ProbeMessage.Noop(),
              onDeletePost: () => ProbeMessage.Noop(),
              onDuplicatePost: () => ProbeMessage.Noop(),
              onOpenFilterCategory: () => ProbeMessage.Noop(),
              onOpenPost: () => ProbeMessage.Noop(),
              onRemoveQueueSlot: () => ProbeMessage.Noop(),
              onResetDisplay: ProbeMessage.Noop(),
              onRetryFailedPost: () => ProbeMessage.Noop(),
              onSelectCalendarRange: () => ProbeMessage.Noop(),
              onSelectViewMode: () => ProbeMessage.Noop(),
              onToggleDisplayProp: () => ProbeMessage.Noop(),
              onToggleFilterBarMenu: () => ProbeMessage.Noop(),
              onToggleRowMenu: () => ProbeMessage.Noop(),
              onToggleShowPublished: () => ProbeMessage.Noop(),
              openFilterBarMenu: null,
              openRowMenuId: null,
              platformFilter: "all",
              posts: northstar.posts,
              queueSlotDayDraft: 1,
              queueSlotTimeDraft: "09:00",
              queueSlots: [{ dayOfWeek: 1, time: "09:00" }],
              searchQuery: "",
              showPublished: true,
              sort: "soonest",
              statusFilter: "all",
              timezone: northstar.timezone,
              viewMode: "queue",
            }),
        });

        const { html } = yield* HtmlServer.renderToHtml(QueueDuplicateHarness, {});
        assert.include(html, "Slot already exists");

        const scene = yield* HtmlScene.make(QueueDuplicateHarness, {});
        scene
          .expect(HtmlLocator.role("button", { name: "Add slot" }))
          .toHaveAttribute("aria-disabled", "true");
        scene
          .expect(Locator.attr("id", "queue-slot-time"))
          .toHaveAttribute("aria-describedby", "queue-slot-hint");
      }),
  );

  it.live(
    "renders No matching members with Clear filters when a Members search matches no rows",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const northstar = snapshot.workspaces[0];
        assert.isDefined(northstar);
        assert.isTrue(northstar.members.length > 0);

        const MembersMsg = UiSchema.TaggedEnum({
          ClearFilters: {},
          Noop: {},
        });
        const MembersFilterHarness = Html.component({
          message: MembersMsg,
          model: Schema.Struct({ searchQuery: Schema.String }),
          name: "MembersFilterHarness",
        }).make({
          init: () => ({ searchQuery: "zzz-no-such-member" }),
          update: {
            ClearFilters: ($) => $.evolve({ searchQuery: "" }),

            Noop: ($) => $.model,
          },
          view: (h, model) =>
            WorkspaceMembersSettingsView(h, {
              activeFilterCategory: null,
              activeTab: "members",
              displayProps: ["email", "mfa"],
              filterQuery: "",
              onBackFilterCategory: MembersMsg.Noop(),
              onChangeFilterQuery: () => MembersMsg.Noop(),
              onChangeRoleFilter: () => MembersMsg.Noop(),
              onChangeSearch: () => MembersMsg.Noop(),
              onChangeSort: () => MembersMsg.Noop(),
              onClearFilters: MembersMsg.ClearFilters(),
              onCloseMenus: MembersMsg.Noop(),
              onCopyInviteLink: () => MembersMsg.Noop(),
              onOpenFilterCategory: () => MembersMsg.Noop(),
              onOpenInviteModal: MembersMsg.Noop(),
              onRemoveMember: () => MembersMsg.Noop(),
              onResetDisplay: MembersMsg.Noop(),
              onRevokeInvitation: () => MembersMsg.Noop(),
              onSelectTab: () => MembersMsg.Noop(),
              onToggleDisplayProp: () => MembersMsg.Noop(),
              onToggleFilterBarMenu: () => MembersMsg.Noop(),
              onToggleRowMenu: () => MembersMsg.Noop(),
              onUpdateMemberRole: () => MembersMsg.Noop(),
              openFilterBarMenu: null,
              openRowMenuId: null,
              roleFilter: "all",
              searchQuery: model.searchQuery,
              sort: "name",
              workspace: northstar,
            }),
        });

        const { html } = yield* HtmlServer.renderToHtml(MembersFilterHarness, {});
        assert.include(html, "No matching members");
        assert.include(html, "Clear filters");
        assert.notInclude(html, "No members yet");

        const play = yield* HtmlPlay.make(MembersFilterHarness, {});
        yield* play.click(HtmlLocator.role("button", { name: "Clear filters" }));
        assert.strictEqual(play.root.model()?.searchQuery, "");
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "shows Enter your name above to respond, disables actions, uses PealTextarea, and renders changesRequested status in ExternalReviewView",
    () =>
      Effect.gen(function* () {
        const ReviewHarness = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ExternalReviewMissingNameHarness",
        }).make({
          init: ($) => $.set(null),
          update: {
            ClosedComposer: ($) => $.model,

            Noop: ($) => $.model,
          },
          view: (h) =>
            ExternalReviewView(h, {
              commentDrafts: {},
              decisions: [
                {
                  comment: "Tighten the opening line.",
                  decidedAt: "2026-12-20T12:00:00Z",
                  decision: "changesRequested",
                  postId: "post_rev_changes",
                  reviewerName: "Dana Sterling",
                },
              ],
              onChangeComment: () => ProbeMessage.Noop(),
              onChangeReviewerName: () => ProbeMessage.Noop(),
              onRecordDecision: () => ProbeMessage.Noop(),
              posts: [
                {
                  dayOfWeek: "Tue",
                  draftPreservedOnFailure: false,
                  failureReason: null,
                  firstComment: "",
                  id: "post_rev_1",
                  instagramFormat: "feed",
                  linkedAdCampaignId: null,
                  liveVerified: false,
                  liveVerifiedNote: null,
                  mediaIds: [],
                  platforms: ["linkedin"],
                  scheduledAtLabel: "2026-12-22T15:00:00Z",
                  sortOrder: 1,
                  status: "inReview",
                  text: "Quarterly launch overview",
                  threadFollowUp: "",
                  tiktokMode: "directPost",
                  title: "Launch overview",
                  xOverrideText: "",
                },
                {
                  dayOfWeek: "Wed",
                  draftPreservedOnFailure: false,
                  failureReason: null,
                  firstComment: "",
                  id: "post_rev_changes",
                  instagramFormat: "feed",
                  linkedAdCampaignId: null,
                  liveVerified: false,
                  liveVerifiedNote: null,
                  mediaIds: [],
                  platforms: ["x"],
                  scheduledAtLabel: "2026-12-23T15:00:00Z",
                  sortOrder: 2,
                  status: "inReview",
                  text: "Product teaser post",
                  threadFollowUp: "",
                  tiktokMode: "directPost",
                  title: "Product teaser",
                  xOverrideText: "",
                },
              ],
              reviewerName: "",
              token: "tok_review_missing_name",
              workspaceName: "Northstar",
            }),
        });

        const { html } = yield* HtmlServer.renderToHtml(ReviewHarness, {});
        assert.include(html, "Enter your name above to respond");
        assert.include(html, "Changes requested");
        assert.include(html, "Tighten the opening line.");
        assert.match(html, /<textarea[^>]*id="review-note-post_rev_1"/u);

        const scene = yield* HtmlScene.make(ReviewHarness, {});
        const requestChangesButtons = scene.all(
          HtmlLocator.role("button", { name: "Request changes" }),
        );
        assert.strictEqual(requestChangesButtons.length, 2);
        for (const button of requestChangesButtons) {
          assert.strictEqual(button.attrs?.["aria-disabled"], "true");
        }
        const approveButtons = scene.all(HtmlLocator.role("button", { name: "Approve" }));
        assert.strictEqual(approveButtons.length, 2);
        for (const button of approveButtons) {
          assert.strictEqual(button.attrs?.["aria-disabled"], "true");
        }
      }),
  );

  it.effect(
    "pretty-prints single-line JSON payloads onto multiple lines when expanding a developer log row",
    () =>
      Effect.gen(function* () {
        const baseWs = makeEmptyWorkspaceRecord({ id: "ws_logs", name: "Acme", slug: "acme" });
        const ws = {
          ...baseWs,
          developerLogs: [
            {
              endpoint: "/api/v1/posts",
              id: "log_json_1",
              kind: "api" as const,
              latencyMs: 142,
              method: "POST",
              requestSummary: '{"platform":"linkedin","title":"Launch"}',
              responseSummary: '{"ok":true,"postId":"post_123"}',
              statusCode: 200,
              timestamp: "2026-12-26 12:00 UTC",
            },
          ],
        };

        const LogsHarness = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "DeveloperLogsPrettyJsonHarness",
        }).make({
          init: ($) => $.set(null),
          update: {
            ClosedComposer: ($) => $.model,

            Noop: ($) => $.model,
          },
          view: (h) =>
            DeveloperLogsSettingsView(h, {
              activeFilterCategory: null,
              copiedFieldId: null,
              displayProps: ["method", "duration"],
              expandedLogId: "log_json_1",
              filterQuery: "",
              kindFilter: "all",
              onBackFilterCategory: ProbeMessage.Noop(),
              onChangeFilterQuery: () => ProbeMessage.Noop(),
              onChangeKindFilter: () => ProbeMessage.Noop(),
              onChangeSearch: () => ProbeMessage.Noop(),
              onChangeSort: () => ProbeMessage.Noop(),
              onChangeStatusFilter: () => ProbeMessage.Noop(),
              onClearFilters: ProbeMessage.Noop(),
              onCloseMenus: ProbeMessage.Noop(),
              onCopyLogPayload: () => ProbeMessage.Noop(),
              onOpenFilterCategory: () => ProbeMessage.Noop(),
              onResetDisplay: ProbeMessage.Noop(),
              onToggleDisplayProp: () => ProbeMessage.Noop(),
              onToggleExpandLog: () => ProbeMessage.Noop(),
              onToggleFilterBarMenu: () => ProbeMessage.Noop(),
              onToggleVolumeChart: () => ProbeMessage.Noop(),
              openFilterBarMenu: null,
              searchQuery: "",
              showVolumeChart: false,
              sort: "newest",
              statusFilter: "all",
              workspace: ws,
            }),
        });

        const { html } = yield* HtmlServer.renderToHtml(LogsHarness, {});
        const codeBlocks = [...html.matchAll(/<code\b[^>]*>([\s\S]*?)<\/code>/gu)];
        assert.strictEqual(codeBlocks.length, 2, "expected request and response JSON code blocks");
        for (const [, blockHtml] of codeBlocks) {
          const lineCount = [...(blockHtml ?? "").matchAll(/<span class="block">/gu)].length;
          assert.isAtLeast(
            lineCount,
            4,
            "single-line JSON object with 2 keys should render across >=4 lines when pretty-printed",
          );
        }
      }),
  );
});
