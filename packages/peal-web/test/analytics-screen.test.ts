import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";
import { Part } from "peal-domain-short-links/Link/Part";
import { App } from "../src/App.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import { formatPeriodDelta } from "../src/screens/AnalyticsScreen.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const wsId = Schema.decodeSync(WorkspaceId)("ws-analytics");
const accIg = Schema.decodeSync(SocialAccountId)("acc-ig-an");
const accBsky = Schema.decodeSync(SocialAccountId)("acc-bsky-an");

const studio: Belonging = {
  workspaceId: wsId,
  name: "North Studio",
  slug: Schema.decodeSync(Slug)("studio"),
  role: "owner",
  twoStepRequired: false,
};

const makeSignedInAuthLayer = () =>
  Layer.mergeAll(
    OfflineAuthCommandsLayer,
    OfflineConnectCommandsLayer,
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({
        _tag: "Authenticated" as const,
        user: {
          id: "user-an",
          email: "alex@example.com",
          name: "Alex",
          image: null,
          impersonatedBy: null,
        },
      }),
    ),
  );

describe("AnalyticsScreen null-vs-zero semantics & live queries", () => {
  it("computes period deltas ONLY when previousKept is true and both values are non-null positive", () => {
    expect(formatPeriodDelta(150, 100, true)).toEqual({ text: "+50%", positive: true });
    expect(formatPeriodDelta(80, 100, true)).toEqual({ text: "-20%", positive: false });
    expect(formatPeriodDelta(150, 100, false)).toBeNull();
    expect(formatPeriodDelta(null, 100, true)).toBeNull();
    expect(formatPeriodDelta(150, null, true)).toBeNull();
    expect(formatPeriodDelta(150, 0, true)).toBeNull();
  });

  it.effect(
    "renders null metrics as '—' (never 0%), suppresses deltas when previousKept is false, blocks unsafe permalinks, switches Views/Reach, and filters by channel",
    () =>
      Effect.gen(function* () {
        const when = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
        const rangesRequested: Array<string> = [];

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          analyticsClient: {
            Comparison: (input: { readonly from: CalendarDay; readonly to: CalendarDay }) => {
              rangesRequested.push(`${input.from}..${input.to}`);
              return Effect.succeed({
                current: {
                  socialAccounts: [
                    {
                      socialAccountId: accIg,
                      platform: "instagram",
                      followers: 1200,
                      totals: {
                        posts: 4,
                        likes: 120,
                        comments: 15,
                        shares: 10,
                        quotes: null,
                        impressions: 2900,
                        clicks: null,
                        reach: 2100,
                        saves: 5,
                        views: 3000,
                      },
                    },
                    {
                      socialAccountId: accBsky,
                      platform: "bluesky",
                      followers: null,
                      totals: {
                        posts: 2,
                        likes: 30,
                        comments: 5,
                        shares: 5,
                        quotes: null,
                        impressions: null,
                        clicks: null,
                        reach: null,
                        saves: null,
                        views: null,
                      },
                    },
                  ],
                  totals: {
                    posts: 6,
                    likes: 150,
                    comments: 20,
                    shares: 15,
                    quotes: null,
                    impressions: 2900,
                    clicks: null,
                    reach: 2100,
                    saves: 5,
                    views: 3000,
                  },
                },
                previousRange: {
                  from: CalendarDay.make("2026-11-01"),
                  to: CalendarDay.make("2026-11-30"),
                },
                previous: {
                  socialAccounts: [],
                  totals: {
                    posts: 3,
                    likes: 75,
                    comments: 10,
                    shares: 5,
                    quotes: null,
                    impressions: 1450,
                    clicks: null,
                    reach: 1050,
                    saves: null,
                    views: null,
                  },
                },
                previousKept: false,
              });
            },
            Days: () =>
              Effect.succeed({
                days: [
                  {
                    socialAccountId: accIg,
                    platform: "instagram",
                    day: CalendarDay.make("2026-12-09"),
                    followers: 1180,
                    following: 120,
                    posts: 40,
                    views: 1200,
                    reach: 900,
                  },
                  {
                    socialAccountId: accIg,
                    platform: "instagram",
                    day: CalendarDay.make("2026-12-10"),
                    followers: 1200,
                    following: 120,
                    posts: 41,
                    views: 1800,
                    reach: 1200,
                  },
                ],
              }),
            Posts: (input: { readonly socialAccountId?: SocialAccountId | null | undefined }) =>
              Effect.succeed({
                posts: [
                  {
                    targetId: Schema.decodeSync(PostTargetId)("tgt-an-1"),
                    postId: Schema.decodeSync(PostId)("post-an-1"),
                    workspaceId: wsId,
                    socialAccountId: accIg,
                    platform: "instagram",
                    platformPostId: "ig-101",
                    permalink: "https://instagram.example.com/p/101",
                    publishedAt: when,
                    source: "peal",
                    untracked: null,
                    refreshedAt: when,
                    latest: {
                      likes: 120,
                      comments: 15,
                      shares: 10,
                      quotes: null,
                      impressions: 2900,
                      clicks: null,
                      reach: 2100,
                      saves: 5,
                      views: 3000,
                    },
                  },
                  {
                    targetId: Schema.decodeSync(PostTargetId)("tgt-an-2"),
                    postId: Schema.decodeSync(PostId)("post-an-2"),
                    workspaceId: wsId,
                    socialAccountId: accIg,
                    platform: "instagram",
                    platformPostId: "ig-102",
                    permalink: "javascript:alert(1)",
                    publishedAt: when,
                    source: "peal",
                    untracked: null,
                    refreshedAt: when,
                    latest: null,
                  },
                ].filter(
                  (row) =>
                    input.socialAccountId === undefined ||
                    input.socialAccountId === null ||
                    row.socialAccountId === input.socialAccountId,
                ),
                cursor: null,
              }),
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play.expect(HtmlLocator.role("heading", { name: "Analytics" })).toHaveCount(1);
          // Totals render (KPI + impressions bar + channel table + posts table) and previousKept=false suppresses +100% deltas
          yield* play.expect(Locator.text("2,900")).toHaveCount(4);
          yield* play.expect(Locator.text("+100%")).toHaveCount(0);
          // Safe HTTPS permalink renders with distinct accessible label; javascript: permalink is stripped
          yield* play
            .expect(HtmlLocator.role("link", { name: /Open post: Instagram POST-AN-/u }))
            .toHaveCount(1);
          yield* play.expect(HtmlLocator.role("link", { name: /POST-AN-2/u })).toHaveCount(0);

          // SVG trend chart renders Views and switches cleanly to Reach via its per-widget Filter button
          yield* play.expect(HtmlLocator.role("img", { name: /Views: 2 days/u })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Filter Daily views" }));
          yield* play.click(HtmlLocator.role("button", { name: /^Metric/u }));
          yield* play.click(HtmlLocator.role("checkbox", { name: /Reach/u }));
          yield* play.expect(HtmlLocator.role("img", { name: /Reach: 2 days/u })).toHaveCount(1);

          // Open "+ New chart" dialog, add a starter preset, rename it via triple-dots menu, and verify resize handles
          yield* play.click(HtmlLocator.role("button", { name: "New chart" }));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "New analytics chart" }))
            .toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Top posts by impressions" }));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Top posts by impressions" }))
            .toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("separator", { name: /Drag right edge to resize Top posts/u }))
            .toHaveCount(1);

          // Narrowing to Bluesky channel via the shared Filter popover renders "—" instead of fabricating 0%
          yield* play.click(HtmlLocator.role("button", { name: "Filter" }));
          yield* play.click(HtmlLocator.role("button", { name: "Channel" }));
          yield* play.click(HtmlLocator.role("checkbox", { name: /ACC-BSKY/u }));
          yield* play.expect(Locator.text("—")).toHaveCount(5);
          yield* play.expect(Locator.text("0%")).toHaveCount(0);
          yield* play.expect(Locator.text("0.00%")).toHaveCount(0);
          yield* play
            .expect(Locator.text("No daily account snapshots in this period."))
            .toHaveCount(2);
          yield* play
            .expect(Locator.text("No tracked posts published during this range."))
            .toHaveCount(2);

          // Switching date range to 7 days inside Filter issues a fresh Comparison query
          const beforeCount = rangesRequested.length;
          // Close the open Channel filter submenu, then reopen Filter to choose Date range
          yield* play.click(HtmlLocator.role("button", { name: "Filter" }));
          yield* play.click(HtmlLocator.role("button", { name: "Filter" }));
          yield* play.click(HtmlLocator.role("button", { name: /^Date range/u }));
          yield* play.click(HtmlLocator.role("checkbox", { name: /7 days/u }));
          expect(rangesRequested.length).toBeGreaterThan(beforeCount);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/analytics" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );

  it.effect(
    "renders Short Links sub-tab, blocks unsafe destination URLs, toggles workspace default, and opens per-day Clicks inspector",
    () =>
      Effect.gen(function* () {
        const createdAt = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
        const chosenDefaults: Array<boolean> = [];
        const codeGood = Schema.decodeSync(ShortCode)("Lnch42a");
        const codeUnsafe = Schema.decodeSync(ShortCode)("BadUrl9");

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          shortLinksClient: {
            List: () =>
              Effect.succeed({
                entries: [
                  {
                    code: codeGood,
                    workspaceId: wsId,
                    socialAccountId: accIg,
                    postId: Schema.decodeSync(PostId)("post-an-1"),
                    targetId: Schema.decodeSync(PostTargetId)("tgt-an-1"),
                    part: Schema.decodeSync(Part)(0),
                    destination: "https://northstudio.example/releases/spring",
                    createdAt,
                    disabled: false,
                    clicks: 173,
                  },
                  {
                    code: codeUnsafe,
                    workspaceId: wsId,
                    socialAccountId: accBsky,
                    postId: Schema.decodeSync(PostId)("post-an-2"),
                    targetId: Schema.decodeSync(PostTargetId)("tgt-an-2"),
                    part: Schema.decodeSync(Part)(0),
                    destination: "javascript:alert(1)",
                    createdAt,
                    disabled: true,
                    clicks: 0,
                  },
                ],
                cursor: null,
              }),
            ChooseDefault: (input: { readonly byDefault: boolean }) => {
              chosenDefaults.push(input.byDefault);
              return Effect.succeed({
                commandId: "cmd-sl-default",
                reply: { byDefault: input.byDefault },
                receipt: { stream: "short-links", version: 1 },
                commits: [],
              });
            },
            Default: {
              snapshot: () => Effect.succeed({ state: { byDefault: false }, cursor: 0 }),
              watch: () => Stream.never,
            },
            Clicks: {
              snapshot: () =>
                Effect.succeed({
                  state: {
                    workspaceId: wsId,
                    socialAccountId: accIg,
                    postId: Schema.decodeSync(PostId)("post-an-1"),
                    targetId: Schema.decodeSync(PostTargetId)("tgt-an-1"),
                    part: Schema.decodeSync(Part)(0),
                    destination: "https://northstudio.example/releases/spring",
                    createdAt,
                    disabled: false,
                    days: {
                      "2026-12-09": 81,
                      "2026-12-10": 92,
                    },
                  },
                  cursor: 0,
                }),
              watch: () => Stream.never,
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // Short links sub-tab loads directly via ?view=short-links
          yield* play.expect(Locator.text("Tracked short links")).toHaveCount(1);
          yield* play.expect(Locator.text("/l/Lnch42a")).toHaveCount(2);
          yield* play.expect(Locator.text("/l/BadUrl9")).toHaveCount(1);
          // Only the safe HTTPS destination gets an anchor link; javascript: is stripped
          yield* play
            .expect(HtmlLocator.role("link", { name: "Open destination URL" }))
            .toHaveCount(1);

          // Toggle workspace default short links on
          yield* play.click(HtmlLocator.role("switch", { name: "Shorten links by default" }));
          expect(chosenDefaults).toEqual([true]);

          // Click a short link button to open SplitInspector with per-day Clicks chart
          yield* play.click(HtmlLocator.role("button", { name: "/l/Lnch42a" }));
          yield* play
            .expect(HtmlLocator.role("img", { name: "Daily clicks for Lnch42a" }))
            .toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/analytics?view=short-links" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );
});
