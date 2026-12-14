import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay, TestMediaQueries } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import type { List as PublishingListQuery } from "peal-domain-publishing/Post/List.query";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { TimeZone } from "peal-domain-shared/TimeZone";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { App } from "../src/App.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { DESKTOP_SPLIT_QUERY } from "../src/collection/SplitInspector.ts";
import {
  addDays,
  addMonths,
  buildMonthGridDays,
  buildWeekDays,
  formatIsoDate,
  formatPeriodHeading,
  localDateKeyOfUtc,
  parseIsoDate,
  periodQueryRange,
} from "../src/lib/calendar.ts";
import { AppRoute } from "../src/routes.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const testUser = {
  id: "user-calendar-test",
  email: "planner@example.com",
  name: "Robin Planner",
  image: null,
  impersonatedBy: null,
} as const;

const wsId = Schema.decodeSync(WorkspaceId)("ws-north");
const wsTwoId = Schema.decodeSync(WorkspaceId)("ws-south");
const accBsky = Schema.decodeSync(SocialAccountId)("acc-bsky");
const accIg = Schema.decodeSync(SocialAccountId)("acc-ig");
const userId = Schema.decodeSync(UserId)("user-calendar-test");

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

const sampleRoster = {
  [accBsky]: {
    platform: "bluesky",
    login: null,
    handle: "north.bsky.social",
    displayName: "North Bluesky",
    avatarUrl: null,
    label: "North Bluesky",
    status: "active",
    reconnectNeeded: false,
    tokenExpiresAt: null,
    tokenRenews: true,
    connectedAt: DateTime.makeUnsafe("2026-01-10T10:00:00Z"),
  },
  [accIg]: {
    platform: "instagram",
    login: "instagramLogin",
    handle: "northstudio",
    displayName: "North Instagram",
    avatarUrl: null,
    label: "North Instagram",
    status: "active",
    reconnectNeeded: false,
    tokenExpiresAt: null,
    tokenRenews: true,
    connectedAt: DateTime.makeUnsafe("2026-01-10T10:00:00Z"),
  },
} satisfies Readonly<Record<string, RosterEntry>>;

const makeSignedInAuth = () =>
  Layer.merge(
    OfflineAuthCommandsLayer,
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({ _tag: "Authenticated" as const, user: testUser }),
    ),
  );

describe("peal-web calendar civil date helpers", () => {
  it("validates strict ISO dates, handles leap years & month-end clamping, and builds Monday-first grids", () => {
    expect(parseIsoDate("2024-02-29")).toEqual({ year: 2024, month: 2, day: 29 });
    expect(parseIsoDate("2026-02-29")).toBeNull();
    expect(parseIsoDate("2026-02-31")).toBeNull();
    expect(parseIsoDate("not-a-date")).toBeNull();

    // Month-end clamping: Jan 31 + 1 month -> Feb 28 (non-leap) or Feb 29 (leap)
    expect(formatIsoDate(addMonths({ year: 2026, month: 1, day: 31 }, 1))).toBe("2026-02-28");
    expect(formatIsoDate(addMonths({ year: 2024, month: 1, day: 31 }, 1))).toBe("2024-02-29");
    expect(formatIsoDate(addDays({ year: 2026, month: 12, day: 31 }, 1))).toBe("2027-01-01");

    // June 2026 starts on Monday June 1 and ends on Tuesday June 30 -> 35 days (5 full weeks)
    const juneGrid = buildMonthGridDays({ year: 2026, month: 6, day: 15 });
    expect(juneGrid.length).toBe(35);
    expect(juneGrid[0]?.iso).toBe("2026-06-01");
    expect(juneGrid.at(-1)?.iso).toBe("2026-07-05");
    expect(juneGrid.filter((d) => d.inCurrentMonth).length).toBe(30);

    // Cross-year week heading
    const crossYearWeek = buildWeekDays({ year: 2026, month: 12, day: 30 });
    expect(crossYearWeek[0]?.iso).toBe("2026-12-28");
    expect(crossYearWeek.at(-1)?.iso).toBe("2027-01-03");
    expect(formatPeriodHeading("week", { year: 2026, month: 12, day: 30 }, crossYearWeek)).toBe(
      "Dec 28, 2026 – Jan 3, 2027",
    );

    // Period query range pads ±1 day for timezone safety
    const range = periodQueryRange(juneGrid);
    expect(DateTime.formatIso(range.from)).toBe("2026-05-31T00:00:00.000Z");
    expect(DateTime.formatIso(range.before)).toBe("2026-07-07T00:00:00.000Z");

    // Local timezone bucketing
    const utc = DateTime.makeUnsafe("2026-06-15T23:30:00Z");
    expect(localDateKeyOfUtc(utc, Schema.decodeSync(TimeZone)("UTC"))).toBe("2026-06-15");
    expect(localDateKeyOfUtc(utc, Schema.decodeSync(TimeZone)("Asia/Tokyo"))).toBe("2026-06-16");
  });
});

describe("peal-web Posts Calendar view (inside Display popover & /calendar redirect)", () => {
  it.effect(
    "renders scheduled posts on Month & Week grids, navigates periods, handles overflow, and runs parent-owned Unschedule",
    () =>
      Effect.gen(function* () {
        const makeRow = (
          id: string,
          isoTime: string,
          title: string,
          accountId = accBsky,
        ): PostRow => ({
          postId: Schema.decodeSync(PostId)(id),
          workspaceId: wsId,
          status: "scheduled",
          result: null,
          scheduledAt: DateTime.makeUnsafe(isoTime),
          createdAt: DateTime.makeUnsafe("2026-06-01T08:00:00Z"),
          socialAccountIds: [accountId],
          tagIds: [],
          queueId: null,
          firstLine: title,
        });

        let posts: ReadonlyArray<PostRow> = [
          makeRow("post-1", "2026-06-15T09:00:00Z", "Morning product launch"),
          makeRow("post-2", "2026-06-15T11:00:00Z", "Noon thread recap", accIg),
          makeRow("post-3", "2026-06-15T14:00:00Z", "Afternoon demo reel"),
          makeRow("post-4", "2026-06-15T17:00:00Z", "Evening Q&A reminder"),
          makeRow("post-july", "2026-07-10T10:00:00Z", "July summer campaign"),
        ];

        const listQueries: Array<{
          readonly from: string | undefined;
          readonly sort: string | undefined;
        }> = [];
        const unscheduleGate = yield* Deferred.make<void>();
        let unscheduledIds: Array<string> = [];

        const mockPublishingClient = {
          List: (input: {
            readonly from?: DateTime.Utc;
            readonly before?: DateTime.Utc;
            readonly sort?: string;
          }) =>
            Effect.sync(() => {
              listQueries.push({
                from: input.from === undefined ? undefined : DateTime.formatIso(input.from),
                sort: input.sort,
              });
              const fromMs =
                input.from === undefined ? -Infinity : DateTime.toEpochMillis(input.from);
              const beforeMs =
                input.before === undefined ? Infinity : DateTime.toEpochMillis(input.before);
              return {
                entries: posts.filter((row) => {
                  if (row.scheduledAt === null) return false;
                  const ms = DateTime.toEpochMillis(row.scheduledAt);
                  return ms >= fromMs && ms < beforeMs;
                }),
                cursor: null,
              };
            }),
          Details: {
            snapshot: (key: string) => {
              const row = posts.find((p) => p.postId === key);
              const state: PostState =
                row === undefined
                  ? { _tag: "Absent" }
                  : {
                      _tag: "Created",
                      workspaceId: wsId,
                      authorId: userId,
                      content: {
                        parts: [{ text: row.firstLine ?? "", media: [], delaySeconds: 0 }],
                      },
                      targets: [
                        {
                          targetId: Schema.decodeSync(PostTargetId)("tgt-1"),
                          socialAccountId: row.socialAccountIds[0] ?? accBsky,
                          round: 1,
                          liveParts: [],
                          calls: [],
                          dueAt: null,
                          status: { _tag: "Pending" },
                        },
                      ],
                      revision: 1,
                      requests: 0,
                      approvedSubject: null,
                      status:
                        row.status === "scheduled" && row.scheduledAt !== null
                          ? {
                              _tag: "Scheduled",
                              schedule: {
                                at: row.scheduledAt,
                                timeZone: Schema.decodeSync(TimeZone)("UTC"),
                              },
                              slot: null,
                              month: "2026-06" as never,
                            }
                          : { _tag: "Draft" },
                    };
              return Effect.succeed({ state, cursor: 1 });
            },
            watch: () => Stream.never,
          },
          UnschedulePost: (input: { readonly postId: string }) =>
            Deferred.await(unscheduleGate).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  unscheduledIds = [...unscheduledIds, input.postId];
                  posts = posts.map((row) =>
                    row.postId === input.postId
                      ? { ...row, status: "draft" as const, scheduledAt: null }
                      : row,
                  );
                }),
              ),
              Effect.as({
                commandId: "cmd-unsched",
                reply: undefined,
                receipt: { stream: `Post/${input.postId}`, version: 2 },
                commits: [{ stream: `Post/${input.postId}`, version: 2 }],
              }),
            ),
        };

        const mockSocialClient = {
          Roster: {
            snapshot: () => Effect.succeed({ state: { accounts: sampleRoster }, cursor: 1 }),
            watch: () => Stream.never,
          },
          Details: {
            snapshot: () => Effect.succeed({ state: { _tag: "Unknown" }, cursor: 0 }),
            watch: () => Stream.never,
          },
        };

        const mockAccessClient = {
          Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
          BySlug: () => Effect.succeed(northWorkspace),
        };

        const layer = Layer.mergeAll(
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/north-studio/calendar?date=2026-06-15" }),
          makeSignedInAuth(),
          OfflineConnectCommandsLayer,
          makeTestWorkspaceDomainsLayer({
            accessClient: mockAccessClient,
            publishingClient: mockPublishingClient,
            socialAccountsClient: mockSocialClient,
          }),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // June 2026 renders with 3 visible pills on June 15 + "+1 more" overflow button
          yield* play.expect(Locator.text("June 2026")).toHaveCount(1);
          yield* play.expect(Locator.text("Morning product launch")).toHaveCount(1);
          yield* play.expect(Locator.text("Noon thread recap")).toHaveCount(1);
          yield* play.expect(Locator.text("Afternoon demo reel")).toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("button", { name: "Show 1 more on Monday, June 15, 2026" }))
            .toHaveCount(1);
          expect(listQueries.some((q) => q.sort === "scheduledAsc")).toBe(true);

          // Clicking "+1 more" switches cleanly to Week view showing all 4 posts on June 15
          yield* play.click(
            HtmlLocator.role("button", { name: "Show 1 more on Monday, June 15, 2026" }),
          );
          yield* play.expect(Locator.text("Evening Q&A reminder")).toHaveCount(1);

          // Click a post card -> fullscreen PostDocumentEditor opens and runs UnschedulePost -> back to Calendar
          yield* play.click(HtmlLocator.role("button", { name: /Morning product launch/u }));
          yield* play
            .expect(HtmlLocator.role("button", { name: "Unschedule to edit" }))
            .toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Unschedule to edit" }));
          yield* Deferred.succeed(unscheduleGate, undefined);
          yield* play
            .expect(HtmlLocator.role("button", { name: "Unschedule to edit" }))
            .toHaveCount(0);
          expect(unscheduledIds).toEqual(["post-1"]);
          yield* play.click(HtmlLocator.role("button", { name: "Posts" }));

          // Switch back to Month and step forward to July 2026 -> July post loads!
          yield* play.click(HtmlLocator.role("button", { name: "Month" }));
          yield* play.click(HtmlLocator.role("button", { name: "Next period" }));
          yield* play.expect(Locator.text("July 2026")).toHaveCount(1);
          yield* play.expect(Locator.text("July summer campaign")).toHaveCount(1);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "opens QuickPostDialog pre-filled with the clicked calendar day's schedule and creates + schedules a post",
    () =>
      Effect.gen(function* () {
        const createdPosts: Array<string> = [];
        const scheduledDates: Array<string> = [];
        const posts: Array<PostRow> = [];

        const mockPublishingClient = {
          List: () => Effect.succeed({ entries: posts, cursor: null }),
          Details: {
            snapshot: () => Effect.succeed({ state: { _tag: "Absent" }, cursor: 0 }),
            watch: () => Stream.never,
          },
          CreatePost: (input: {
            readonly postId: string;
            readonly content: { readonly parts: ReadonlyArray<{ readonly text: string }> };
          }) =>
            Effect.sync(() => {
              createdPosts.push(input.content.parts[0]?.text ?? "");
              return {
                commandId: "cmd-create",
                reply: undefined,
                receipt: { stream: `Post/${input.postId}`, version: 1 },
                commits: [{ stream: `Post/${input.postId}`, version: 1 }],
              };
            }),
          SchedulePost: (input: {
            readonly postId: string;
            readonly when: {
              readonly _tag: string;
              readonly date?: {
                readonly year: number;
                readonly month: number;
                readonly day: number;
              };
            };
          }) =>
            Effect.sync(() => {
              if (input.when.date !== undefined) {
                scheduledDates.push(
                  `${input.when.date.year}-${String(input.when.date.month).padStart(2, "0")}-${String(input.when.date.day).padStart(2, "0")}`,
                );
              }
              posts.push({
                postId: Schema.decodeSync(PostId)(input.postId),
                workspaceId: wsId,
                status: "scheduled",
                result: null,
                scheduledAt: DateTime.makeUnsafe("2026-06-15T09:00:00Z"),
                createdAt: DateTime.makeUnsafe("2026-06-01T08:00:00Z"),
                socialAccountIds: [accBsky],
                tagIds: [],
                queueId: null,
                firstLine: createdPosts.at(-1) ?? "",
              });
              return {
                commandId: "cmd-schedule",
                reply: undefined,
                receipt: { stream: `Post/${input.postId}`, version: 2 },
                commits: [{ stream: `Post/${input.postId}`, version: 2 }],
              };
            }),
        };

        const mockSocialClient = {
          Roster: {
            snapshot: () => Effect.succeed({ state: { accounts: sampleRoster }, cursor: 1 }),
            watch: () => Stream.never,
          },
          Details: {
            snapshot: () => Effect.succeed({ state: { _tag: "Unknown" }, cursor: 0 }),
            watch: () => Stream.never,
          },
        };

        const mockAccessClient = {
          Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
          BySlug: () => Effect.succeed(northWorkspace),
        };

        const layer = Layer.mergeAll(
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/north-studio/calendar?date=2026-06-15" }),
          makeSignedInAuth(),
          OfflineConnectCommandsLayer,
          makeTestWorkspaceDomainsLayer({
            accessClient: mockAccessClient,
            publishingClient: mockPublishingClient,
            socialAccountsClient: mockSocialClient,
          }),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play.expect(Locator.text("June 2026")).toHaveCount(1);

          // Click the quick-schedule button on June 15, 2026
          yield* play.click(
            HtmlLocator.role("button", { name: "Schedule post on Monday, June 15, 2026" }),
          );

          // Dialog opens with schedule switch ON and "Schedule post" submit button!
          const scheduleSwitch = HtmlLocator.role("switch", { name: "Schedule for later" });
          yield* play.expect(scheduleSwitch).toHaveAttribute("aria-checked", "true");
          yield* play.expect(Locator.attr("id", "quick-post-schedule-at")).toHaveCount(1);

          // Enter copy, pick channel, and submit
          yield* play.type(
            HtmlLocator.role("textbox", { name: "Post copy" }),
            "Scheduled right from Calendar",
          );
          yield* play.click(HtmlLocator.role("button", { name: "Channels" }));
          yield* play.click(HtmlLocator.role("checkbox", { name: "North Bluesky" }));
          yield* play.click(HtmlLocator.role("button", { name: "Schedule post" }));

          // Post is created, scheduled on 2026-06-15, opens in fullscreen studio, and appears on the calendar when returning!
          yield* play.expect(HtmlLocator.role("button", { name: "Posts" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Posts" }));
          yield* play
            .expect(HtmlLocator.role("button", { name: /Scheduled right from Calendar/u }))
            .toHaveCount(1);
          expect(createdPosts).toEqual(["Scheduled right from Calendar"]);
          expect(scheduledDates).toEqual(["2026-06-15"]);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "recovers cleanly on WorkspaceNotFound by emitting WorkspaceRevoked and switching to remaining workspace",
    () =>
      Effect.gen(function* () {
        let workspacesCalls = 0;
        const mockAccessClient = {
          Workspaces: () =>
            Effect.sync(() => {
              workspacesCalls += 1;
              return {
                workspaces:
                  workspacesCalls === 1 ? [northWorkspace, southWorkspace] : [southWorkspace],
              };
            }),
          BySlug: () => Effect.succeed(southWorkspace),
        };

        const mockPublishingClient = {
          List: () =>
            workspacesCalls === 1
              ? Effect.fail(WorkspaceNotFound.make({}))
              : Effect.succeed({ entries: [], cursor: null }),
          Details: {
            snapshot: () => Effect.succeed({ state: { _tag: "Absent" }, cursor: 0 }),
            watch: () => Stream.never,
          },
        };

        const layer = Layer.mergeAll(
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/north-studio/calendar?date=2026-06-15" }),
          makeSignedInAuth(),
          OfflineConnectCommandsLayer,
          makeTestWorkspaceDomainsLayer({
            accessClient: mockAccessClient,
            publishingClient: mockPublishingClient,
          }),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          // After WorkspaceNotFound on north-studio, AccessUI.Workspaces refetches and navigates to south-brand
          yield* play.expect(Locator.attr("href", "/south-brand/posts")).toHaveCount(3);
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveCount(1);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "supports Mobile Agenda, URL ?filter= boot, keyboard shortcuts (f/m/w/t/c), Drawer-visible mutation alerts, and InspectorRequestedDelete",
    () =>
      Effect.gen(function* () {
        const postBsky = Schema.decodeSync(PostId)("post-cal-bsky");
        const postIg = Schema.decodeSync(PostId)("post-cal-ig");
        const postDone = Schema.decodeSync(PostId)("post-cal-done");

        let posts: ReadonlyArray<PostRow> = [
          {
            postId: postBsky,
            workspaceId: wsId,
            status: "scheduled",
            result: null,
            scheduledAt: DateTime.makeUnsafe("2026-06-15T09:00:00Z"),
            createdAt: DateTime.makeUnsafe("2026-06-01T08:00:00Z"),
            socialAccountIds: [accBsky],
            tagIds: [],
            queueId: null,
            firstLine: "Bluesky launch note",
          },
          {
            postId: postIg,
            workspaceId: wsId,
            status: "scheduled",
            result: null,
            scheduledAt: DateTime.makeUnsafe("2026-06-16T11:00:00Z"),
            createdAt: DateTime.makeUnsafe("2026-06-01T08:00:00Z"),
            socialAccountIds: [accIg],
            tagIds: [],
            queueId: null,
            firstLine: "Instagram story drop",
          },
          {
            postId: postDone,
            workspaceId: wsId,
            status: "finished",
            result: "published",
            scheduledAt: DateTime.makeUnsafe("2026-06-15T15:00:00Z"),
            createdAt: DateTime.makeUnsafe("2026-06-01T08:00:00Z"),
            socialAccountIds: [accBsky],
            tagIds: [],
            queueId: null,
            firstLine: "Published recap",
          },
        ];

        const deletedIds: Array<string> = [];

        const mockPublishingClient = {
          List: () => Effect.succeed({ entries: posts, cursor: null }),
          Details: {
            snapshot: (key: string) => {
              const row = posts.find((p) => p.postId === key);
              const state: PostState =
                row === undefined
                  ? { _tag: "Absent" }
                  : {
                      _tag: "Created",
                      workspaceId: wsId,
                      authorId: userId,
                      content: {
                        parts: [{ text: row.firstLine ?? "", media: [], delaySeconds: 0 }],
                      },
                      targets: [
                        {
                          targetId: Schema.decodeSync(PostTargetId)("tgt-cal-1"),
                          socialAccountId: row.socialAccountIds[0] ?? accBsky,
                          round: 1,
                          liveParts: [],
                          calls: [],
                          dueAt: null,
                          status:
                            row.status === "finished"
                              ? {
                                  _tag: "Published",
                                  publishedAt: row.scheduledAt!,
                                  platformPostId: "bsky-1",
                                  permalink: null,
                                  keptPrivate: false,
                                  thumbnailNotSet: false,
                                }
                              : { _tag: "Pending" },
                        },
                      ],
                      revision: 1,
                      requests: 0,
                      approvedSubject: null,
                      status:
                        row.status === "finished"
                          ? {
                              _tag: "Finished",
                              schedule: {
                                at: row.scheduledAt!,
                                timeZone: Schema.decodeSync(TimeZone)("UTC"),
                              },
                              startedAt: row.scheduledAt!,
                              finishedAt: row.scheduledAt!,
                              month: "2026-06" as never,
                              result: "published",
                            }
                          : {
                              _tag: "Scheduled",
                              schedule: {
                                at: row.scheduledAt!,
                                timeZone: Schema.decodeSync(TimeZone)("UTC"),
                              },
                              slot: null,
                              month: "2026-06" as never,
                            },
                    };
              return Effect.succeed({ state, cursor: 1 });
            },
            watch: () => Stream.never,
          },
          UnschedulePost: () =>
            Effect.fail(MissingPermission.make({ permission: "posts.schedule" })),
          DeletePost: (input: { readonly postId: string }) =>
            Effect.sync(() => {
              deletedIds.push(input.postId);
              posts = posts.filter((row) => row.postId !== input.postId);
              return {
                commandId: "cmd-del-cal",
                reply: undefined,
                receipt: { stream: `Post/${input.postId}`, version: 2 },
                commits: [{ stream: `Post/${input.postId}`, version: 2 }],
              };
            }),
        };

        const mockSocialClient = {
          Roster: {
            snapshot: () => Effect.succeed({ state: { accounts: sampleRoster }, cursor: 1 }),
            watch: () => Stream.never,
          },
          Details: {
            snapshot: () => Effect.succeed({ state: { _tag: "Unknown" }, cursor: 0 }),
            watch: () => Stream.never,
          },
        };

        const mockAccessClient = {
          Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
          BySlug: () => Effect.succeed(northWorkspace),
        };

        const layer = Layer.mergeAll(
          TestHost.layer(),
          TestMediaQueries.layer,
          Router.memory({
            routes: AppRoute,
            url: "/north-studio/calendar?date=2026-06-15&filter=channel:is:acc-bsky",
          }),
          makeSignedInAuth(),
          OfflineConnectCommandsLayer,
          makeTestWorkspaceDomainsLayer({
            accessClient: mockAccessClient,
            publishingClient: mockPublishingClient,
            socialAccountsClient: mockSocialClient,
          }),
        );

        yield* Effect.gen(function* () {
          // Mobile viewport (`(width > 640px)` = false, `DESKTOP_SPLIT_QUERY` = false)
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // URL filter hides Instagram post; Mobile Agenda shows Bluesky posts
          yield* play.expect(Locator.text("Bluesky launch note")).toHaveCount(1);
          yield* play.expect(Locator.text("Published recap")).toHaveCount(1);
          yield* play.expect(Locator.text("Instagram story drop")).toHaveCount(0);

          // Press `w` -> Week agenda shows empty days ("No posts scheduled")
          yield* play.press("w");
          yield* play.expect(Locator.text("No posts scheduled")).toHaveCount(6);

          // Clear filters -> Instagram post appears!
          yield* play.click(HtmlLocator.role("button", { name: "Clear" }));
          yield* play.expect(Locator.text("Instagram story drop")).toHaveCount(1);

          // Click scheduled post -> fullscreen PostDocumentEditor opens on mobile with inline alert on permission failure
          yield* play.click(HtmlLocator.role("button", { name: /Bluesky launch note/u }));
          yield* play.expect(HtmlLocator.role("button", { name: "Posts" })).toHaveCount(1);

          // Unschedule rejects -> error alert renders cleanly in fullscreen studio
          yield* play.click(HtmlLocator.role("button", { name: "Unschedule to edit" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("You don't have permission for this action.");

          // Return to Calendar, switch to wide month grid, test `m`, `f`, and `c` shortcuts
          yield* play.click(HtmlLocator.role("button", { name: "Posts" }));
          yield* TestMediaQueries.set("(width > 640px)", true);
          yield* TestMediaQueries.set(DESKTOP_SPLIT_QUERY, true);
          yield* TestHost.settle;
          yield* play.press("m");
          yield* play.expect(Locator.text("June 2026")).toHaveCount(1);

          yield* play.press("f");
          yield* play.expect(HtmlLocator.role("textbox", { name: "Add filter…" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Filter" }));
          yield* play.expect(HtmlLocator.role("textbox", { name: "Add filter…" })).toHaveCount(0);

          yield* play.press("c");
          yield* play.expect(HtmlLocator.role("textbox", { name: "Post copy" })).toHaveCount(1);
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("dialog"),
              HtmlLocator.role("button", { name: "Close" }),
            ),
          );
          yield* play.expect(HtmlLocator.role("textbox", { name: "Post copy" })).toHaveCount(0);

          // Delete finished post from fullscreen studio (2-step confirm) -> returns cleanly to Calendar!
          yield* play.click(HtmlLocator.role("button", { name: /Published recap/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Delete post" }));
          yield* play.click(HtmlLocator.role("button", { name: "Delete post" }));
          yield* play.expect(Locator.text("June 2026")).toHaveCount(1);
          expect(deletedIds).toEqual([postDone]);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "surfaces load-more failure alert on Calendar pagination and recovers on retry or load-more WorkspaceNotFound",
    () =>
      Effect.gen(function* () {
        const postPage1 = Schema.decodeSync(PostId)("post-page-1");
        const postPage2 = Schema.decodeSync(PostId)("post-page-2");
        const page1Row: PostRow = {
          postId: postPage1,
          workspaceId: wsId,
          status: "scheduled",
          result: null,
          scheduledAt: DateTime.makeUnsafe("2026-06-15T09:00:00Z"),
          createdAt: DateTime.makeUnsafe("2026-06-01T08:00:00Z"),
          socialAccountIds: [accBsky],
          tagIds: [],
          queueId: null,
          firstLine: "Page one launch",
        };
        const page2Row: PostRow = {
          ...page1Row,
          postId: postPage2,
          scheduledAt: DateTime.makeUnsafe("2026-06-16T09:00:00Z"),
          firstLine: "Page two launch",
        };

        let page2Attempt = 0;
        let workspacesCalls = 0;

        const mockAccessClient = {
          Workspaces: () =>
            Effect.sync(() => {
              workspacesCalls += 1;
              return {
                workspaces:
                  workspacesCalls === 1 ? [northWorkspace, southWorkspace] : [southWorkspace],
              };
            }),
          BySlug: () => Effect.succeed(southWorkspace),
        };

        const mockPublishingClient = {
          List: (
            _input: (typeof PublishingListQuery)["~input"],
            options?: { readonly after?: string | undefined },
          ) => {
            if (options?.after === undefined) {
              return Effect.succeed({
                entries: workspacesCalls === 1 ? [page1Row] : [],
                cursor: workspacesCalls === 1 ? "p2" : null,
              });
            }
            page2Attempt += 1;
            if (page2Attempt === 1) {
              return Effect.fail({ _tag: "TemporaryOutage" as const });
            }
            if (page2Attempt === 2) {
              return Effect.succeed({ entries: [page2Row], cursor: "p3" });
            }
            return Effect.fail(WorkspaceNotFound.make({}));
          },
          Details: {
            snapshot: () => Effect.succeed({ state: { _tag: "Absent" }, cursor: 0 }),
            watch: () => Stream.never,
          },
        };

        const layer = Layer.mergeAll(
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/north-studio/calendar?date=2026-06-15" }),
          makeSignedInAuth(),
          OfflineConnectCommandsLayer,
          makeTestWorkspaceDomainsLayer({
            accessClient: mockAccessClient,
            publishingClient: mockPublishingClient,
          }),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play.expect(Locator.text("Page one launch")).toHaveCount(1);
          const loadMoreBtn = HtmlLocator.role("button", { name: "Load more posts in period" });
          yield* play.expect(loadMoreBtn).toHaveCount(1);

          // 1st Load more fails -> alert appears cleanly
          yield* play.click(loadMoreBtn);
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Unable to load more posts in this period. Try again.");

          // 2nd Load more succeeds -> page 2 post renders and alert clears
          yield* play.click(loadMoreBtn);
          yield* play.expect(Locator.text("Page two launch")).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("alert")).toHaveCount(0);

          // 3rd Load more fails with WorkspaceNotFound -> switches to remaining workspace!
          yield* play.click(loadMoreBtn);
          yield* play.expect(Locator.attr("href", "/south-brand/posts")).toHaveCount(3);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "switches PostsScreen between List and Calendar layouts directly from the Display popover",
    () =>
      Effect.gen(function* () {
        const scheduledPost: PostRow = {
          postId: Schema.decodeSync(PostId)("post-switch-1"),
          workspaceId: wsId,
          status: "scheduled",
          result: null,
          scheduledAt: DateTime.makeUnsafe("2026-06-15T09:00:00Z"),
          createdAt: DateTime.makeUnsafe("2026-06-01T08:00:00Z"),
          socialAccountIds: [accBsky],
          tagIds: [],
          queueId: null,
          firstLine: "Display popover calendar switch",
        };

        const mockPublishingClient = {
          List: () => Effect.succeed({ entries: [scheduledPost], cursor: null }),
          Details: {
            snapshot: () => Effect.succeed({ state: { _tag: "Absent" }, cursor: 0 }),
            watch: () => Stream.never,
          },
        };

        const mockAccessClient = {
          Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
          BySlug: () => Effect.succeed(northWorkspace),
        };

        const layer = Layer.mergeAll(
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/north-studio/posts?date=2026-06-15" }),
          makeSignedInAuth(),
          OfflineConnectCommandsLayer,
          makeTestWorkspaceDomainsLayer({
            accessClient: mockAccessClient,
            publishingClient: mockPublishingClient,
          }),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Display" }));
          yield* play.expect(HtmlLocator.role("tab", { name: "List" })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("tab", { name: "Board" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("tab", { name: "Calendar" }));

          // Calendar view renders inline inside PostsScreen with Month/Week controls
          yield* play.expect(HtmlLocator.role("button", { name: "Month" })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("button", { name: "Week" })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("button", { name: "Today" })).toHaveCount(1);
        }).pipe(Effect.provide(layer));
      }),
  );
});
