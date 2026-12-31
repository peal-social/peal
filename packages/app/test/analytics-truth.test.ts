import { assert, describe, it } from "@effect/vitest";
import type { AnalyticsTimeSeries, OrganicDailyPoint } from "@peal/shared/AnalyticsTimeSeries";
import { CalendarDay } from "@peal/shared/CalendarDay";
import { PostId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { Story } from "effect/ui/testing";
import { toOrganicMetrics } from "../src/api/DomainRpcClient.ts";
import { App } from "../src/App.ts";
import { trendRequestOf } from "../src/app/AnalyticsTrendLoader.ts";
import { analyticsView, buildOrganicCsv } from "../src/features/analytics/AnalyticsView.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { TrendRequest } from "../src/state/AnalyticsTrend.ts";
import {
  organicTrendChart,
  paidTrendChart,
  trendGapNote,
  TrendOutcome,
  trendOutcomeFor,
} from "../src/state/AnalyticsTrend.ts";
import type { SampleOrganicMetric } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { liveBrowser } from "./live-browser.ts";

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });
type ViewOptions = Parameters<typeof analyticsView<typeof ProbeMessage.Type>>[1];

const from = CalendarDay.make("2026-12-10");
const to = CalendarDay.make("2026-12-13");

const metric = (counts: Partial<SampleOrganicMetric> = {}): SampleOrganicMetric => ({
  comments: null,
  impressions: null,
  likes: null,
  origin: "native",
  platform: "bluesky",
  postId: "sa_1:3kabc",
  postTitle: "Launch day",
  publishedDate: "Dec 9, 2026",
  shares: null,
  views: null,
  ...counts,
});

const render = (options: Partial<ViewOptions>) => {
  const Probe = Html.component({
    message: ProbeMessage,
    model: Schema.Null,
    name: "AnalyticsTruthProbe",
  }).make({
    init: ($) => $.set(null),
    update: { Noop: ($) => $.model },
    view: (h) =>
      analyticsView(h, {
        activeMetric: "impressions",
        chartRange: "7d",
        hoveredChartIndex: null,
        metrics: [metric()],
        onDownloadCsv: ProbeMessage.Noop(),
        onHoverChartPoint: () => ProbeMessage.Noop(),
        onSelectChartRange: () => ProbeMessage.Noop(),
        onSelectMetric: () => ProbeMessage.Noop(),
        onSelectOriginFilter: () => ProbeMessage.Noop(),
        originFilter: "all",
        ...options,
      }),
  });

  return Effect.map(HtmlServer.renderToHtml(Probe, {}), ({ html }) => html);
};

const point = (date: string, counts: Partial<OrganicDailyPoint>): OrganicDailyPoint => ({
  clicks: null,
  comments: null,
  date,
  engagements: null,
  impressions: null,
  likes: null,
  origin: "peal",
  saves: null,
  shares: null,
  views: null,
  ...counts,
});

const organicSeries = (points: readonly OrganicDailyPoint[]): AnalyticsTimeSeries => ({
  from,
  organic: { points, youtubePoints: [] },
  paid: null,
  scope: "organic",
  strictSeparationInvariant: "organic_and_paid_never_blended",
  to,
});

describe("a number the network didn't report", () => {
  it.effect("is a dash on the page, in the total too, and never a zero", () =>
    Effect.gen(function* () {
      const html = yield* render({ metrics: [metric({ likes: 0 })] });

      assert.include(html, "Not reported");
      assert.include(html, ">—<");
      // A real zero still says zero.
      assert.match(html, /tabular-nums[^>]*>0</u);
    }),
  );

  it("is an empty cell in the export", () => {
    const csv = buildOrganicCsv([metric({ likes: 0, postTitle: "A;=1+1" })]);

    assert.strictEqual(csv.split("\n")[1], `sa_1:3kabc,'A;=1+1,bluesky,native,"Dec 9, 2026",,0,,,`);
  });

  it.effect("keeps its total when other posts have one", () =>
    Effect.gen(function* () {
      const html = yield* render({
        metrics: [metric(), metric({ impressions: 1234, postId: "sa_1:other" })],
      });

      assert.include(html, "1.2k");
    }),
  );
});

describe("a synced post", () => {
  const posts = makeInitialWorkspaceSnapshot().workspaces.flatMap((sample) =>
    sample.posts.slice(0, 1).map((post) => ({ ...post, id: "post_1" })),
  );
  const workspace = { posts: posts.slice(0, 1), timezone: "America/New_York" };
  const row = {
    comments: null,
    impressions: null,
    likes: 3,
    platform: "instagram" as const,
    postId: null,
    saves: null,
    shares: null,
    source: "native" as const,
    views: null,
  };

  it("is named by its title in Peal, then its text, then its network and the end of its id", () => {
    const metrics = toOrganicMetrics(
      {
        a: { ...row, caption: "Ignored", postId: PostId.make("post_1"), source: "peal" },
        b: { ...row, caption: "  First\nline " },
        "sa_1:17900001234567": { ...row, externalPostId: "17900001234567" },
      },
      workspace,
    );

    assert.deepStrictEqual(
      metrics.map(({ origin, postTitle }) => [origin, postTitle]),
      [
        ["peal", workspace.posts[0]?.title],
        ["native", "First line"],
        ["native", "Instagram post 234567"],
      ],
    );
  });

  it("has its day in the workspace's time zone, and only a web address as a link", () => {
    const [known, unknown] = toOrganicMetrics(
      {
        a: {
          ...row,
          permalink: "https://www.instagram.com/p/abc/",
          publishedAt: DateTime.makeUnsafe("2026-12-25T02:00:00Z"),
        },
        b: { ...row, permalink: "javascript:alert(1)" },
      },
      workspace,
    );

    assert.strictEqual(known?.publishedDate, "Dec 24, 2026");
    assert.strictEqual(known?.permalink, "https://www.instagram.com/p/abc/");
    assert.strictEqual(unknown?.publishedDate, "");
    assert.isUndefined(unknown?.permalink);
  });
});

describe("the daily trend", () => {
  const points = [
    point("2026-12-10", { impressions: 10 }),
    point("2026-12-10", { impressions: 4, origin: "native" }),
    point("2026-12-12", { impressions: 30 }),
  ];

  it("draws Peal next to native, with a gap for a day nobody read", () => {
    const chart = organicTrendChart(
      { points },
      { from, metric: "impressions", originFilter: "all", to },
    );

    assert.deepStrictEqual(chart.points, [
      { label: "Dec 10", primary: 10, secondary: 4 },
      { label: "Dec 11", primary: null, secondary: null },
      { label: "Dec 12", primary: 30, secondary: null },
    ]);
    assert.isNull(trendGapNote(chart));
  });

  it("follows the filter of the page", () => {
    const chart = organicTrendChart(
      { points },
      { from, metric: "impressions", originFilter: "native", to },
    );

    assert.deepStrictEqual(chart.points, [{ label: "Dec 10", primary: 4 }]);
    assert.include(trendGapNote(chart) ?? "", "after 2 days");
  });

  it("says when a metric was never reported, which more days won't change", () => {
    const chart = organicTrendChart({ points }, { from, metric: "views", originFilter: "all", to });

    assert.include(trendGapNote(chart) ?? "", "No daily numbers for this metric");
  });

  it("has no line for spend in two currencies, but counts their clicks together", () => {
    const paid = (date: string, network: "google" | "meta", spendMinorUnits: number) => ({
      clicks: 2,
      conversionValueMinorUnits: null,
      conversions: 1,
      date,
      impressions: 9,
      network,
      spendMinorUnits,
    });
    const series = {
      spendByCurrency: [
        { currency: "EUR", points: [paid("2026-12-10", "meta", 500)] },
        {
          currency: "USD",
          points: [paid("2026-12-10", "meta", 700), paid("2026-12-11", "google", 90)],
        },
      ],
    };

    assert.deepStrictEqual(paidTrendChart(series, { from, metric: "spend", to }).points, []);
    const clicks = paidTrendChart(series, { from, metric: "clicks", to });
    assert.deepStrictEqual(clicks.points, [
      { label: "Dec 10", primary: 4, secondary: null },
      { label: "Dec 11", primary: null, secondary: 2 },
    ]);
    assert.deepStrictEqual(clicks.networks, [["meta"], ["google"]]);
  });

  it.effect("is drawn once two days are in, and explained before that", () =>
    Effect.gen(function* () {
      const drawn = yield* render({ trendSeries: organicSeries(points) });
      assert.include(drawn, "organic-impressions-grad-primary");
      assert.include(drawn, "Dec 11: Peal —, Native —");

      const early = yield* render({ trendSeries: organicSeries(points.slice(0, 2)) });
      assert.notInclude(early, "organic-impressions-grad-primary");
      assert.include(early, "Daily trend appears after 2 days of synced snapshots.");
      // Another range may have more days, so it stays within reach.
      assert.include(early, 'aria-label="Chart time range"');
    }),
  );
});

describe("loading the daily trend", () => {
  const openAnalytics = Effect.gen(function* () {
    const path = "/live/analytics";
    const workspace = makeEmptyWorkspaceRecord({ id: "ws_live", name: "Live", slug: "live" });
    const story = yield* Story.make(App, {
      route: AppRoute.Analytics({ params: { workspace: "live" } }),
    }).pipe(
      Effect.provide([
        Router.memory({ routes: AppRoute, url: path }),
        WorkspaceSnapshotQuery.layerSample,
        makeAppPersistenceLayer({ userId: "usr_live", workspaceId: "ws_live" }),
      ]),
    );
    story.loaded("persistedWorkspace", story.model.snapshot);
    const { model } = story;

    return {
      ...model,
      authStatus: "authenticated" as const,
      snapshot: { ...model.snapshot, activeWorkspaceId: workspace.id, workspaces: [workspace] },
    };
  });

  it.effect("asks for what the page shows, and for nothing in the demo or elsewhere", () =>
    Effect.gen(function* () {
      const model = yield* openAnalytics;
      const ads = AppRoute.Ads({ params: { workspace: "live" } });
      yield* liveBrowser("/live/analytics");

      assert.deepInclude(trendRequestOf(model), { range: "14d", scope: "organic" });
      assert.deepInclude(trendRequestOf({ ...model, route: ads }), { scope: "paid" });
      assert.isNull(trendRequestOf({ ...model, adsTab: "queue", route: ads }));
      assert.isNull(trendRequestOf({ ...model, isDemoMode: true }));
      assert.isNull(trendRequestOf({ ...model, authStatus: "checking" }));
      assert.isNull(
        trendRequestOf({ ...model, route: AppRoute.Media({ params: { workspace: "live" } }) }),
      );
    }).pipe(Effect.scoped),
  );

  it("shows only the answer to what is asked now", () => {
    const request: TrendRequest = {
      attempt: 0,
      range: "7d",
      scope: "organic",
      workspaceId: "ws_live",
    };
    const trend = { outcome: TrendOutcome.Failed(), request };

    assert.deepStrictEqual(trendOutcomeFor(trend, { ...request }), TrendOutcome.Failed());
    assert.isNull(trendOutcomeFor(trend, { ...request, range: "30d" }));
    assert.isNull(trendOutcomeFor(trend, { ...request, attempt: 1 }));
    assert.isNull(trendOutcomeFor(trend, { ...request, workspaceId: "ws_other" }));
  });
});
