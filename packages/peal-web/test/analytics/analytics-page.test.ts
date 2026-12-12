import { assert, describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Schema, Stream } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { Command, Query, UiSchema } from "effect/ui";
import { Html, HtmlFiles } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DownloadExportCommand } from "#analytics/export-download.ts";
import { addWidget, BoardSchema, defaultBoard, periodRange } from "#analytics/widgets.ts";
import type { Board } from "#analytics/widgets.ts";
import { AnalyticsUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { CurrentCalendarDayQuery, ShowToastCommand } from "#app-context.ts";
import {
  LoadAnalyticsWidgetsCommand,
  SaveAnalyticsWidgetsCommand,
} from "#browser/storage-commands.ts";
import { BrowserStorage } from "#browser/storage.ts";
import { AnalyticsPage } from "#pages/analytics.ts";

const wsId = WorkspaceId.make("ws_analytics_board_test_1");
const saId = SocialAccountId.make("sa_analytics_board_test_1");
const postId = PostId.make("pst_analytics_board_test_1");
const today = CalendarDay.make("2026-11-15");
const todayDate = { day: 15, month: 11, year: 2026 };

const makeTestFilesLayer = () => {
  const saved: File[] = [];

  return {
    layer: Layer.succeed(HtmlFiles.Files, {
      download: (file) =>
        Effect.sync(() => {
          saved.push(file);
        }),
      pick: () => Effect.never,
    }),
    saved,
  };
};

describe("Analytics widgets persistence commands", () => {
  it.effect("persists widget boards per (userId, workspaceId) without leaking across users", () => {
    const customAda = addWidget(defaultBoard, "bestTimes", "best-1");
    const observed: Board[] = [];

    const Msg = UiSchema.TaggedEnum({
      Loaded: { board: BoardSchema },
      SaveCustom: {},
    });

    const BoardProbe = Html.component({
      message: Msg,
      model: Schema.Struct({
        board: BoardSchema,
        loaded: Schema.Boolean,
      }),
      name: "AnalyticsBoardProbe",
      props: Schema.Struct({
        userId: Schema.String,
        workspaceId: Schema.String,
      }),
    }).make({
      init: ($) =>
        $.set({ board: defaultBoard, loaded: false }).run(
          LoadAnalyticsWidgetsCommand.make({
            userId: $.props.userId,
            workspaceId: $.props.workspaceId,
          }).pipe(Command.map((board) => Msg.Loaded({ board }))),
        ),
      update: {
        Loaded: ($, { board }) => {
          observed.push(board);

          return $.evolve({ board, loaded: true });
        },
        SaveCustom: ($) =>
          $.evolve({ board: customAda }).run(
            SaveAnalyticsWidgetsCommand.make({
              board: customAda,
              userId: $.props.userId,
              workspaceId: $.props.workspaceId,
            }).pipe(Command.asNoop),
          ),
      },
      view: (h, model) =>
        h.div.children(
          h.span.children(model.loaded ? String(model.board.widgets.length) : "loading"),
          h.button.on("click", () => Msg.SaveCustom()).children("Save"),
        ),
    });

    const layer = Layer.mergeAll(
      TestHost.layer(),
      Query.layer(),
      Layer.mergeAll(LoadAnalyticsWidgetsCommand.layer, SaveAnalyticsWidgetsCommand.layer).pipe(
        Layer.provide(BrowserStorage.memoryLayer),
      ),
    );

    return Effect.gen(function* () {
      const adaFirst = yield* HtmlPlay.make(BoardProbe, { userId: "usr_ada", workspaceId: wsId });

      yield* adaFirst.expect(Locator.text(String(defaultBoard.widgets.length))).toExist();
      yield* adaFirst.click(HtmlLocator.role("button", { name: "Save" }));
      yield* adaFirst.expect(Locator.text(String(customAda.widgets.length))).toExist();

      const adaSecond = yield* HtmlPlay.make(BoardProbe, { userId: "usr_ada", workspaceId: wsId });

      yield* adaSecond.expect(Locator.text(String(customAda.widgets.length))).toExist();

      const bob = yield* HtmlPlay.make(BoardProbe, { userId: "usr_bob", workspaceId: wsId });

      yield* bob.expect(Locator.text(String(defaultBoard.widgets.length))).toExist();

      const otherWs = yield* HtmlPlay.make(BoardProbe, {
        userId: "usr_ada",
        workspaceId: "ws_other",
      });

      yield* otherWs.expect(Locator.text(String(defaultBoard.widgets.length))).toExist();

      assert.deepStrictEqual(observed, [defaultBoard, customAda, defaultBoard, defaultBoard]);
    }).pipe(Effect.provide(layer));
  });
});

describe("AnalyticsPage wiring", () => {
  it.effect(
    "renders widget board, applies 7d/30d/90d quick range across widgets, omits duplicate Export widget, and downloads CSV + NDJSON from view bar",
    () => {
      const files = makeTestFilesLayer();
      const requestedUrls: string[] = [];

      const httpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((req, url) => {
          requestedUrls.push(url.toString());

          const format = url.searchParams.get("format");
          const isNdjson = format === "ndjson";

          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(isNdjson ? '{"postId":"p1"}\n' : "postId,likes\np1,42\n", {
                headers: {
                  "content-disposition": isNdjson
                    ? 'attachment; filename="peal-posts.ndjson"'
                    : 'attachment; filename="peal-posts.csv"',
                  "content-type": isNdjson ? "application/x-ndjson" : "text/csv; charset=utf-8",
                },
              }),
            ),
          );
        }).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://app.test"))),
      );

      const sampleComparison = {
        current: {
          socialAccounts: [
            {
              followers: 1200,
              platform: "bluesky" as const,
              socialAccountId: saId,
              totals: {
                clicks: 18,
                comments: 9,
                impressions: 2400,
                likes: 75,
                posts: 3,
                quotes: 4,
                reach: 1900,
                saves: 11,
                shares: 12,
                views: null,
              },
            },
          ],
          totals: {
            clicks: 18,
            comments: 9,
            impressions: 2400,
            likes: 75,
            posts: 3,
            quotes: 4,
            reach: 1900,
            saves: 11,
            shares: 12,
            views: null,
          },
        },
        previous: {
          socialAccounts: [],
          totals: {
            clicks: 10,
            comments: 5,
            impressions: 1800,
            likes: 50,
            posts: 2,
            quotes: 2,
            reach: 1400,
            saves: 6,
            shares: 8,
            views: null,
          },
        },
        previousKept: true,
        previousRange: {
          from: CalendarDay.make("2026-09-17"),
          to: CalendarDay.make("2026-10-16"),
        },
      };

      const layer = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        files.layer,
        Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
        CurrentCalendarDayQuery.toLayer(Effect.succeed(() => Effect.succeed(today))),
        Layer.mergeAll(LoadAnalyticsWidgetsCommand.layer, SaveAnalyticsWidgetsCommand.layer).pipe(
          Layer.provide(BrowserStorage.memoryLayer),
        ),
        DownloadExportCommand.layer.pipe(Layer.provide(httpLayer)),
        SocialAccountsUI.Roster.toLayer(
          Effect.succeed(() =>
            Stream.make({
              cursor: 1,
              state: Option.some({
                accounts: {
                  [saId]: {
                    avatarUrl: null,
                    connectedAt: null,
                    displayName: "Peal Studio",
                    handle: "@peal.bsky.social",
                    label: null,
                    login: null,
                    platform: "bluesky" as const,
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
        AnalyticsUI.Comparison.toLayer(Effect.succeed(() => Effect.succeed(sampleComparison))),
        AnalyticsUI.Days.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              days: [
                {
                  day: today,
                  followers: 1200,
                  following: 50,
                  platform: "bluesky" as const,
                  posts: 3,
                  reach: 1900,
                  socialAccountId: saId,
                  views: 2400,
                },
              ],
            }),
          ),
        ),
        AnalyticsUI.Posts.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              cursor: null,
              posts: [
                {
                  latest: {
                    clicks: 18,
                    comments: 9,
                    impressions: 2400,
                    likes: 75,
                    quotes: 4,
                    reach: 1900,
                    saves: 11,
                    shares: 12,
                    views: null,
                  },
                  permalink: "https://bsky.app/profile/peal/post/1",
                  platform: "bluesky" as const,
                  platformPostId: "at://did:plc:peal/app.bsky.feed.post/1",
                  postId,
                  publishedAt: DateTime.makeUnsafe("2026-11-10T14:00:00Z"),
                  refreshedAt: DateTime.makeUnsafe("2026-11-15T10:00:00Z"),
                  socialAccountId: saId,
                  source: "peal" as const,
                  targetId: PostTargetId.make("pt_analytics_board_test_1"),
                  untracked: null,
                  workspaceId: wsId,
                },
              ],
            }),
          ),
        ),
        AnalyticsUI.Engagement.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              days: [{ comments: 9, day: today, likes: 75, quotes: 4, shares: 12 }],
            }),
          ),
        ),
        AnalyticsUI.SocialAccountSnapshots.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              counters: {
                followers: 1200,
                following: 50,
                posts: 3,
              },
              days: [],
              platform: "bluesky" as const,
              refreshedAt: DateTime.makeUnsafe("2026-11-15T10:00:00Z"),
              socialAccountId: saId,
              workspaceId: wsId,
            }),
          ),
        ),
        AnalyticsUI.BestTimes.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              best: [{ hour: 14, median: 88, posts: 5, weekday: "tuesday" as const }],
              enough: true,
              hours: [{ hour: 14, median: 88, posts: 5, weekday: "tuesday" as const }],
              posts: 24,
            }),
          ),
        ),
      );

      return Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AnalyticsPage, {
          locale: "en" as const,
          userId: "usr_ada",
          workspaceId: wsId,
        });

        // Default board renders organic metrics and top posts
        yield* play.expect(Locator.text("Organic metrics only")).toExist();
        yield* play.expect(Locator.text("Peal Studio")).toExist();

        // Each widget names its period and channel selects and its ⋯ after itself.
        const followersPeriod = HtmlLocator.role("combobox", { name: "Followers — Period" });
        yield* play.expect(followersPeriod).toHaveText("Last 30 days");
        yield* play.expect(HtmlLocator.role("combobox", { name: "Followers — Channel" })).toExist();
        yield* play
          .expect(HtmlLocator.role("button", { name: "More options for Followers" }))
          .toExist();
        // The range line keeps each end's ISO date in a time element.
        const thirty = periodRange("30", todayDate, "UTC");
        yield* play
          .expect(Locator.and(Locator.tag("time"), Locator.attr("datetime", thirty.from)))
          .toExist();

        // Single-metric widget cards do not repeat their card title as an inner metric label.
        yield* play
          .expect(
            Locator.inside(Locator.attr("data-slot", "widget-metric"), Locator.text("Followers")),
          )
          .toBeAbsent();
        yield* play
          .expect(
            Locator.inside(Locator.attr("data-slot", "widget-metric"), Locator.text("Engagement")),
          )
          .toBeAbsent();

        // Changing the view-bar 7d / 30d / 90d quick range updates every compatible dashboard widget.
        const seven = periodRange("7", todayDate, "UTC");
        const engagementPeriod = HtmlLocator.role("combobox", { name: "Engagement — Period" });
        const quick7d = HtmlLocator.role("button", { name: "7d" });
        const quick30d = HtmlLocator.role("button", { name: "30d" });
        const quick90d = HtmlLocator.role("button", { name: "90d" });

        yield* play.click(quick7d);
        yield* play.expect(quick7d).toHaveAttribute("aria-pressed", "true");
        yield* play.expect(followersPeriod).toHaveText("Last 7 days");
        yield* play.expect(engagementPeriod).toHaveText("Last 7 days");
        yield* play
          .expect(Locator.and(Locator.tag("time"), Locator.attr("datetime", seven.from)))
          .toExist();

        // Changing a single widget's period overrides that widget independently, clears the
        // view-bar pressed state so mixed boards show no falsely active pill, and lets clicking
        // 7d again re-sync every compatible widget back to 7d.
        const ninety = periodRange("90", todayDate, "UTC");
        yield* play.click(followersPeriod);
        yield* play.click(HtmlLocator.role("option", { name: "Last 90 days" }));
        yield* play.expect(followersPeriod).toHaveText("Last 90 days");
        yield* play.expect(engagementPeriod).toHaveText("Last 7 days");
        yield* play.expect(quick7d).toHaveAttribute("aria-pressed", "false");
        yield* play.expect(quick30d).toHaveAttribute("aria-pressed", "false");
        yield* play.expect(quick90d).toHaveAttribute("aria-pressed", "false");
        yield* play
          .expect(Locator.and(Locator.tag("time"), Locator.attr("datetime", ninety.from)))
          .toExist();

        // Clicking 7d again re-applies 7d across all compatible widgets (no lockout).
        yield* play.click(quick7d);
        yield* play.expect(quick7d).toHaveAttribute("aria-pressed", "true");
        yield* play.expect(followersPeriod).toHaveText("Last 7 days");
        yield* play.expect(engagementPeriod).toHaveText("Last 7 days");

        // Changing every report widget individually to 90d syncs both the pill and quickRange (Export).
        const topPostsPeriod = HtmlLocator.role("combobox", { name: "Top posts — Period" });
        const activityPeriod = HtmlLocator.role("combobox", {
          name: "Engagement over time — Period",
        });
        for (const select of [followersPeriod, topPostsPeriod, engagementPeriod, activityPeriod]) {
          yield* play.click(select);
          yield* play.click(HtmlLocator.role("option", { name: "Last 90 days" }));
        }
        yield* play.expect(quick90d).toHaveAttribute("aria-pressed", "true");

        // Switch back to 7d before verifying Export URL uses the synced range.
        yield* play.click(quick7d);
        yield* play.expect(quick7d).toHaveAttribute("aria-pressed", "true");

        // Engagement over time switches between its chart and its table.
        yield* play.click(HtmlLocator.role("button", { name: "Table" }));
        yield* play.expect(HtmlLocator.role("columnheader", { name: "Day" })).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Chart" }));
        yield* play.expect(HtmlLocator.role("columnheader", { name: "Day" })).toBeAbsent();

        // Open Add Widgets drawer: Best Times is available, duplicate Export widget is gone.
        yield* play.click(HtmlLocator.role("button", { name: "Add widgets" }));
        yield* play.expect(HtmlLocator.role("button", { name: "Add Export" })).toBeAbsent();
        yield* play.click(HtmlLocator.role("button", { name: "Add Best times" }));
        yield* play.click(HtmlLocator.role("button", { name: "Close" }));

        // Best Times widget renders ranked slot from AnalyticsUI.BestTimes
        yield* play.expect(Locator.text("Tuesday at 14:00 · 88")).toExist();

        // Download Posts as CSV and NDJSON via the single view-bar Export popover
        yield* play.click(HtmlLocator.role("button", { name: "Export" }));
        yield* play.click(HtmlLocator.role("button", { name: "Posts of the range (CSV)" }));
        expect(files.saved.map((f) => f.name)).toStrictEqual(["peal-posts.csv"]);
        expect(requestedUrls[0]).toContain("format=csv");
        expect(requestedUrls[0]).toContain("kind=posts");
        expect(requestedUrls[0]).toContain(`from=${seven.from}`);

        // Switch format to NDJSON and download Posts as NDJSON
        yield* play.click(HtmlLocator.role("button", { name: "NDJSON" }));
        yield* play.click(HtmlLocator.role("button", { name: "Posts of the range (NDJSON)" }));
        expect(files.saved.map((f) => f.name)).toStrictEqual([
          "peal-posts.csv",
          "peal-posts.ndjson",
        ]);
        expect(requestedUrls[1]).toContain("format=ndjson");
      }).pipe(Effect.provide(layer));
    },
  );
});
