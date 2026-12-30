import { assert, describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import {
  mapDomainPostsViewToSamplePosts,
  retryPostRpc,
  savePostRpc,
} from "../src/api/DomainRpcClient.ts";
import { resetRuntimeConfig } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import { parseLogTimestampMs, postToDraft } from "../src/app/AppHelpers.ts";
import {
  dayOfWeekInZone,
  deviceTimeZone,
  formatDateTimeInZone,
  localDateTimeInputToIsoUtc,
  nextOpenQueueSlot,
  parseLocalDateTimeInput,
  supportedTimeZonesForSelect,
  utcToLocalDateTimeInput,
} from "../src/app/ScheduleTime.ts";
import { ComposerDraft } from "../src/features/composer/ComposerView.ts";
import { publishView } from "../src/features/publish/PublishView.ts";
import { workspaceGeneralSettingsView } from "../src/features/settings/WorkspaceSettingsViews.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SampleConnection, SamplePost } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  SamplePost as SamplePostSchema,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer({ userId: "user_sched_test", workspaceId: "ws_northstar" }),
  );

const RpcWireRequestSchema = Schema.Struct({
  _tag: Schema.String,
  id: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
  payload: Schema.optional(Schema.Unknown),
  tag: Schema.optional(Schema.String),
});

interface CapturedRpcCall {
  readonly payloadJson: string;
  readonly tag: string;
}

let activeMockFetch: typeof fetch | null = null;
let rpcFetchInstalled = false;

const withMockLiveRpc = async <A>(fn: (calls: CapturedRpcCall[]) => Promise<A>): Promise<A> => {
  const calls: CapturedRpcCall[] = [];
  const originalFetch = globalThis.fetch;
  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalLocationDescriptor = Object.getOwnPropertyDescriptor(globalThis, "location");

  const mockLocation = {
    assign: () => undefined,
    href: "https://app.peal.example/northstar/publish",
    origin: "https://app.peal.example",
    pathname: "/northstar/publish",
    protocol: "https:",
    search: "",
  };

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: mockLocation,
      sessionStorage: {
        getItem: () => null,
        removeItem: () => undefined,
        setItem: () => undefined,
      },
    },
    writable: true,
  });
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: mockLocation,
    writable: true,
  });

  const mockFetch: typeof fetch = async (_input, init) => {
    let rawBody = "";
    const body = init?.body;
    if (Predicate.isString(body)) {
      rawBody = body;
    } else if (body instanceof Uint8Array) {
      rawBody = new TextDecoder().decode(body);
    } else if (body !== null && body !== undefined) {
      rawBody = await new Response(body).text();
    }

    const responses: string[] = [];
    for (const line of rawBody.split("\n")) {
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        continue;
      }

      const parsed: unknown = JSON.parse(trimmed);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        const maybeRequest = Schema.decodeUnknownOption(RpcWireRequestSchema)(item);
        if (maybeRequest._tag !== "Some" || maybeRequest.value._tag !== "Request") {
          continue;
        }

        const tag = maybeRequest.value.tag ?? "";
        calls.push({ payloadJson: JSON.stringify(maybeRequest.value.payload ?? {}), tag });
        const updateReply = tag.includes("UpdatePost") ? { revision: 1 } : null;
        responses.push(
          JSON.stringify({
            _tag: "Exit",
            exit: {
              _tag: "Success",
              value: {
                commandId: "cmd_test",
                commits: [{ stream: "post", version: 1 }],
                reply: tag.includes("CreatePost") ? { postId: "post_wire_1" } : updateReply,
                stream: "post",
                version: 1,
              },
            },
            requestId: maybeRequest.value.id ?? 0,
          }),
        );
      }
    }

    return new Response(`${responses.join("\n")}\n`, {
      headers: { "content-type": "application/ndjson" },
      status: 200,
    });
  };

  resetRuntimeConfig();
  activeMockFetch = mockFetch;
  if (!rpcFetchInstalled) {
    const delegatingFetch: typeof fetch = (input, init) =>
      activeMockFetch !== null ? activeMockFetch(input, init) : originalFetch(input, init);
    globalThis.fetch = delegatingFetch;
    rpcFetchInstalled = true;
  }

  try {
    return await fn(calls);
  } finally {
    resetRuntimeConfig();
    activeMockFetch = null;
    if (originalWindowDescriptor !== undefined) {
      Object.defineProperty(globalThis, "window", originalWindowDescriptor);
    } else {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: undefined,
        writable: true,
      });
    }
    if (originalLocationDescriptor !== undefined) {
      Object.defineProperty(globalThis, "location", originalLocationDescriptor);
    } else {
      Object.defineProperty(globalThis, "location", {
        configurable: true,
        value: undefined,
        writable: true,
      });
    }
  }
};

const SchedulePayloadSchema = Schema.Struct({
  input: Schema.optional(
    Schema.Struct({
      postId: Schema.optional(Schema.String),
      scheduledAt: Schema.String,
      timeZone: Schema.String,
    }),
  ),
  postId: Schema.optional(Schema.String),
  scheduledAt: Schema.optional(Schema.String),
  timeZone: Schema.optional(Schema.String),
});

const SchedulePayloadJsonSchema = Schema.fromJsonString(SchedulePayloadSchema);

const extractScheduleFields = (call: CapturedRpcCall) => {
  const decoded = Schema.decodeSync(SchedulePayloadJsonSchema)(call.payloadJson);

  return {
    postId: decoded.input?.postId ?? decoded.postId ?? "",
    scheduledAt: decoded.input?.scheduledAt ?? decoded.scheduledAt ?? "",
    timeZone: decoded.input?.timeZone ?? decoded.timeZone ?? "",
  };
};

const sampleLinkedInConnection: SampleConnection = {
  expiresInDays: null,
  handle: "@northstar",
  health: "connected",
  id: "acc_li_1",
  name: "Northstar LinkedIn",
  platform: "linkedin",
  xAnalyticsOptIn: false,
};

describe("Scheduling timestamps, timezone conversion, calendar grouping, retry & approved status", () => {
  it("preserves exact hour/minute/second in parseLogTimestampMs instead of collapsing to 00:00 UTC", () => {
    const tMorning = parseLogTimestampMs("Dec 15, 2026 · 08:30:15");
    const tAfternoonPm = parseLogTimestampMs("Dec 15, 2026 · 04:41 PM");
    const tLate = parseLogTimestampMs("Dec 15, 2026 · 19:05:42");

    assert.equal(tMorning, Date.UTC(2026, 11, 15, 8, 30, 15));
    assert.equal(tAfternoonPm, Date.UTC(2026, 11, 15, 16, 41, 0));
    assert.equal(tLate, Date.UTC(2026, 11, 15, 19, 5, 42));
    assert.isBelow(tMorning, tAfternoonPm);
    assert.isBelow(tAfternoonPm, tLate);
  });

  it("starts a new workspace in the device's time zone, or UTC when the device names none", () => {
    expect(deviceTimeZone("Europe/Paris")).toBe("Europe/Paris");
    expect(deviceTimeZone("+01:00")).toBe("UTC");
  });

  it("converts wall-clock datetime-local to exact ISO UTC for America/New_York, DST transitions, PM times, later today, and 3-week-out edits on the RPC wire", async () => {
    // 1. New York afternoon PM time (EST, UTC-5)
    const nyAfternoonIso = localDateTimeInputToIsoUtc("2027-01-15T15:30", "America/New_York");
    assert.equal(nyAfternoonIso, "2027-01-15T20:30:00.000Z");

    await withMockLiveRpc(async (calls) => {
      const result = await savePostRpc({
        connections: [sampleLinkedInConnection],
        editingPostId: null,
        instagramFormat: "feed",
        mediaIds: [],
        mode: "schedule",
        nowMs: Date.UTC(2027, 0, 10, 12, 0, 0),
        platforms: ["linkedin"],
        scheduledAt: nyAfternoonIso,
        text: "Afternoon launch in NY",
        threadFollowUp: "",
        tiktokMode: "directPost",
        timeZone: "America/New_York",
        workspaceId: "ws_ny",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      });

      assert.isTrue(result.ok);
      const scheduleCall = calls.find((call) => call.tag.includes("SchedulePost"));
      assert.isDefined(scheduleCall);
      const fields = extractScheduleFields(scheduleCall);
      assert.equal(fields.scheduledAt, "2027-01-15T20:30:00.000Z");
      assert.equal(fields.timeZone, "America/New_York");
    });

    // 2. DST spring-forward gap & fall-back overlap in America/New_York
    const dstSpringIso = localDateTimeInputToIsoUtc("2027-03-14T02:30", "America/New_York");
    // 02:30 does not exist on Mar 14 2027 in NY -> compatible disambiguation picks 03:30 EDT = 07:30Z
    assert.equal(dstSpringIso, "2027-03-14T07:30:00.000Z");

    const dstSummerIso = localDateTimeInputToIsoUtc("2027-07-15T15:30", "America/New_York");
    // EDT is UTC-4 -> 15:30 EDT = 19:30Z
    assert.equal(dstSummerIso, "2027-07-15T19:30:00.000Z");

    const dstFallIso = localDateTimeInputToIsoUtc("2027-11-07T01:30", "America/New_York");
    // 01:30 occurs twice on Nov 7 2027 in NY -> compatible picks earlier EDT = 05:30Z
    assert.equal(dstFallIso, "2027-11-07T05:30:00.000Z");

    await withMockLiveRpc(async (calls) => {
      const result = await savePostRpc({
        connections: [sampleLinkedInConnection],
        editingPostId: null,
        instagramFormat: "feed",
        mediaIds: [],
        mode: "schedule",
        nowMs: Date.UTC(2027, 2, 1, 12, 0, 0),
        platforms: ["linkedin"],
        scheduledAt: dstSpringIso,
        text: "DST spring-forward post",
        threadFollowUp: "",
        tiktokMode: "directPost",
        timeZone: "America/New_York",
        workspaceId: "ws_ny",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      });

      assert.isTrue(result.ok);
      const scheduleCall = calls.find((call) => call.tag.includes("SchedulePost"));
      assert.isDefined(scheduleCall);
      assert.equal(extractScheduleFields(scheduleCall).scheduledAt, "2027-03-14T07:30:00.000Z");
    });

    // 3. "Later today": must NOT collapse to 00:00 UTC in the past or shift 7 days
    const nowSameDayMs = Date.UTC(2027, 0, 15, 14, 0, 0); // 09:00 EST
    const laterTodayIso = localDateTimeInputToIsoUtc("2027-01-15T16:45", "America/New_York");
    assert.equal(laterTodayIso, "2027-01-15T21:45:00.000Z");

    await withMockLiveRpc(async (calls) => {
      const result = await savePostRpc({
        connections: [sampleLinkedInConnection],
        editingPostId: null,
        instagramFormat: "feed",
        mediaIds: [],
        mode: "schedule",
        nowMs: nowSameDayMs,
        platforms: ["linkedin"],
        scheduledAt: laterTodayIso,
        text: "Later today post",
        threadFollowUp: "",
        tiktokMode: "directPost",
        timeZone: "America/New_York",
        workspaceId: "ws_ny",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      });

      assert.isTrue(result.ok);
      const scheduleCall = calls.find((call) => call.tag.includes("SchedulePost"));
      assert.isDefined(scheduleCall);
      const fields = extractScheduleFields(scheduleCall);
      assert.equal(fields.scheduledAt, "2027-01-15T21:45:00.000Z");
      assert.isAbove(Date.parse(fields.scheduledAt), nowSameDayMs);
    });

    // 4. Editing a post scheduled 3 weeks out preserves its exact date on re-save
    const threeWeeksOutUtc = DateTime.makeUnsafe("2027-02-05T20:15:00.000Z"); // Feb 5, 15:15 EST
    const hydratedPosts = mapDomainPostsViewToSamplePosts(
      {
        post_three_weeks: {
          parts: [{ mediaIds: [], text: "Original copy" }],
          previewText: "Original copy",
          scheduledAt: threeWeeksOutUtc,
          status: "scheduled",
          targets: [{ platform: "linkedin" }],
        },
      },
      [],
      "America/New_York",
    );
    const hydrated = hydratedPosts[0];
    assert.isDefined(hydrated);
    assert.equal(hydrated.scheduledAt, "2027-02-05T20:15:00.000Z");
    assert.equal(hydrated.scheduledAtLabel, "Fri, Feb 5 · 15:15");

    const editDraft = postToDraft(hydrated, "America/New_York");
    assert.equal(editDraft.scheduledAt, "2027-02-05T20:15:00.000Z");
    assert.equal(editDraft.scheduledAtLocal, "2027-02-05T15:15");

    await withMockLiveRpc(async (calls) => {
      const result = await savePostRpc({
        connections: [sampleLinkedInConnection],
        editingPostId: editDraft.editingPostId,
        instagramFormat: editDraft.instagramFormat,
        mediaIds: editDraft.mediaIds,
        mode: "schedule",
        nowMs: nowSameDayMs,
        platforms: editDraft.platforms,
        scheduledAt: editDraft.scheduledAt ?? null,
        text: "Updated copy without changing schedule",
        threadFollowUp: "",
        tiktokMode: editDraft.tiktokMode,
        timeZone: "America/New_York",
        workspaceId: "ws_ny",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      });

      assert.isTrue(result.ok);
      const scheduleCall = calls.find((call) => call.tag.includes("SchedulePost"));
      assert.isDefined(scheduleCall);
      assert.equal(extractScheduleFields(scheduleCall).scheduledAt, "2027-02-05T20:15:00.000Z");
    });

    // 5. Refusing past schedule times sends zero RPC requests
    await withMockLiveRpc(async (calls) => {
      const pastIso = localDateTimeInputToIsoUtc("2027-01-15T08:00", "America/New_York");
      const result = await savePostRpc({
        connections: [sampleLinkedInConnection],
        editingPostId: null,
        instagramFormat: "feed",
        mediaIds: [],
        mode: "schedule",
        nowMs: nowSameDayMs,
        platforms: ["linkedin"],
        scheduledAt: pastIso,
        text: "Should be rejected",
        threadFollowUp: "",
        tiktokMode: "directPost",
        timeZone: "America/New_York",
        workspaceId: "ws_ny",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      });

      assert.isFalse(result.ok);
      assert.include(result.error, "future");
      assert.equal(calls.length, 0);
    });
  });

  it("decodes legacy persisted SamplePost and ComposerDraft records without scheduledAt cleanly", () => {
    const legacyPost = Schema.decodeSync(SamplePostSchema)({
      dayOfWeek: "Mon",
      draftPreservedOnFailure: false,
      failureReason: null,
      firstComment: "",
      id: "post_legacy",
      instagramFormat: "feed",
      linkedAdCampaignId: null,
      liveVerified: false,
      liveVerifiedNote: null,
      mediaIds: [],
      platforms: ["linkedin"],
      scheduledAtLabel: "Mon · 10:00",
      sortOrder: 1,
      status: "draft",
      text: "Legacy persisted post",
      threadFollowUp: "",
      tiktokMode: "directPost",
      title: "Legacy",
      xOverrideText: "",
    });
    assert.isUndefined(legacyPost.scheduledAt);

    const legacyDraft = Schema.decodeSync(ComposerDraft)({
      dayOfWeek: "Tue",
      editingPostId: null,
      firstComment: "",
      instagramFormat: "feed",
      mediaIds: [],
      platforms: ["linkedin"],
      scheduledAtLabel: "Tue · 10:00",
      text: "Legacy draft",
      threadFollowUp: "",
      tiktokMode: "directPost",
      title: "Legacy Draft",
      xLinkCapConfirmed: false,
      xOverrideText: "",
    });
    assert.isUndefined(legacyDraft.scheduledAt);
    assert.isUndefined(legacyDraft.scheduledAtLocal);
  });

  it("retryPostRpc sends ONLY SchedulePost at now and NEVER UpdatePost", async () => {
    const retryNowMs = Date.UTC(2027, 0, 15, 18, 22, 30);

    await withMockLiveRpc(async (calls) => {
      const result = await retryPostRpc({
        nowMs: retryNowMs,
        postId: "post_partial_fail_1",
        timeZone: "America/New_York",
        workspaceId: "ws_ny",
      });

      assert.isTrue(result.ok);
      assert.equal(calls.length, 1);
      const firstCall = calls[0];
      assert.isDefined(firstCall);
      assert.isTrue(firstCall.tag.includes("SchedulePost"));
      assert.isFalse(calls.some((call) => call.tag.includes("UpdatePost")));
      const fields = extractScheduleFields(firstCall);
      assert.equal(fields.postId, "post_partial_fail_1");
      assert.equal(fields.scheduledAt, "2027-01-15T18:22:30.000Z");
      assert.equal(fields.timeZone, "America/New_York");
    });
  });

  it("formats domain posts in workspace timezone, sorts by real scheduledAt, and preserves approved status separately from scheduled", () => {
    const posts = mapDomainPostsViewToSamplePosts(
      {
        post_approved: {
          parts: [{ mediaIds: [], text: "Approved waiting for slot" }],
          previewText: "Approved waiting for slot",
          scheduledAt: null,
          status: "approved",
          targets: [{ platform: "linkedin" }],
        },
        post_later: {
          parts: [{ mediaIds: [], text: "Scheduled later" }],
          previewText: "Scheduled later",
          scheduledAt: DateTime.makeUnsafe("2027-02-20T18:00:00.000Z"),
          status: "scheduled",
          targets: [{ platform: "linkedin" }],
        },
        post_sooner: {
          parts: [{ mediaIds: [], text: "Scheduled sooner" }],
          previewText: "Scheduled sooner",
          scheduledAt: DateTime.makeUnsafe("2027-01-10T01:30:00.000Z"), // Jan 9 20:30 in America/New_York!
          status: "scheduled",
          targets: [{ platform: "linkedin" }],
        },
      },
      [],
      "America/New_York",
    );

    const approved = posts.find((post) => post.id === "post_approved");
    const later = posts.find((post) => post.id === "post_later");
    const sooner = posts.find((post) => post.id === "post_sooner");

    assert.isDefined(approved);
    assert.isDefined(later);
    assert.isDefined(sooner);

    // Approved must NOT become scheduled
    assert.equal(approved.status, "approved");
    assert.isNull(approved.scheduledAt);
    assert.equal(approved.scheduledAtLabel, "Not scheduled");

    // 2027-01-10T01:30:00.000Z in America/New_York is Sat, Jan 9 · 20:30 (crosses UTC midnight!)
    assert.equal(sooner.scheduledAtLabel, "Sat, Jan 9 · 20:30");
    assert.equal(sooner.dayOfWeek, "Sat");
    assert.equal(formatDateTimeInZone(sooner.scheduledAt, "Asia/Tokyo"), "Sun, Jan 10 · 10:30");

    // Soonest sortOrder must reflect real scheduledAt epoch ms, not object key order
    assert.isBelow(sooner.sortOrder, later.sortOrder);
  });

  it.effect(
    "renders all IANA timezones plus stored custom timezone in workspaceGeneralSettingsView",
    () =>
      Effect.gen(function* () {
        const workspace = makeEmptyWorkspaceRecord({
          id: "ws_tz",
          name: "Berlin Team",
          slug: "berlin-team",
          timezone: "Europe/Berlin",
        });

        const list = supportedTimeZonesForSelect([workspace.timezone, "Pacific/Auckland"]);
        assert.isAbove(list.length, 50);
        assert.include(list, "Europe/Berlin");
        assert.include(list, "Pacific/Auckland");
        assert.include(list, "UTC");

        const TzProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "TzProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            workspaceGeneralSettingsView(h, {
              copiedFieldId: null,
              erasureCompleted: false,
              logoColorDraft: workspace.logoColor,
              nameDraft: workspace.name,
              onChangeLogoColorDraft: () => ProbeMessage.Noop(),
              onChangeNameDraft: () => ProbeMessage.Noop(),
              onChangeSlugDraft: () => ProbeMessage.Noop(),
              onChangeTimezoneDraft: () => ProbeMessage.Noop(),
              onCopyWorkspaceId: ProbeMessage.Noop(),
              onOpenDeleteWorkspaceModal: ProbeMessage.Noop(),
              onSaveWorkspaceIdentity: ProbeMessage.Noop(),
              onSaveWorkspaceTimezone: ProbeMessage.Noop(),
              slugDraft: workspace.slug,
              timezoneDraft: "Europe/Berlin",
              workspace: workspace,
            }),
        });

        const rendered = yield* HtmlServer.renderToHtml(TzProbe, {});
        assert.include(rendered.html, 'value="Europe/Berlin"');
        assert.include(rendered.html, 'value="Australia/Sydney"');
      }),
  );

  it.effect(
    "groups Week and Month calendar cells by exact local date in workspace timezone, prefills exact clicked date on +, sorts Soonest first by scheduledAt, and renders Approved distinctly with Schedule action",
    () =>
      Effect.gen(function* () {
        const calendarScene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({
            params: { workspace: "northstar" },
            search: { view: "calendar" },
          }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish?view=calendar")));

        calendarScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        // Week of Dec 14-20, 2026 shows Q4 Vision Latency Benchmarks (scheduled Dec 16)
        calendarScene.expect(Locator.text("Dec 14–20, 2026")).toExist();
        calendarScene.expect(Locator.text("Q4 Vision Latency Benchmarks")).toExist();

        // Advancing to Next week (Dec 21-27, 2026) must NOT repeat Dec 14-20 posts!
        calendarScene.click(HtmlLocator.role("button", { name: "Next week" }));
        calendarScene.expect(Locator.text("Dec 21–27, 2026")).toExist();
        calendarScene
          .expect(Locator.text("Q4 Vision Latency Benchmarks", { exact: false }))
          .toBeAbsent();

        // Switch to Month view -> December 2026 shows Dec 16 post, January 2027 does NOT
        calendarScene.click(HtmlLocator.role("button", { name: "Month" }));
        calendarScene.expect(Locator.text("December 2026")).toExist();
        calendarScene.expect(Locator.text("Q4 Vision Latency Benchmarks")).toExist();

        calendarScene.click(HtmlLocator.role("button", { name: "Next month" }));
        calendarScene.expect(Locator.text("January 2027")).toExist();
        calendarScene
          .expect(Locator.text("Q4 Vision Latency Benchmarks", { exact: false }))
          .toBeAbsent();

        // Clicking "+" on January 2027 25 prefills the Composer draft with 2027-01-25T10:00 in America/New_York
        const calendarStory = yield* Story.make(App, {
          route: AppRoute.Publish({
            params: { workspace: "northstar" },
            search: { view: "calendar" },
          }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish?view=calendar")));
        const appNav = Router.navigable(AppRoute);
        calendarStory.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        calendarStory.send(AppMessage.OpenedNewPostForDate({ date: "2027-01-25" }));
        calendarStory.resolve(
          appNav.PublishNew.push({ params: { workspace: "northstar" } }),
          "navigated",
        );
        calendarStory.send(
          AppMessage.ChangedRoute({
            route: AppRoute.PublishNew({ params: { workspace: "northstar" } }),
          }),
        );
        assert.equal(calendarStory.model.composerDraft.scheduledAtLocal, "2027-01-25T10:00");
        assert.equal(calendarStory.model.composerDraft.scheduledAt, "2027-01-25T15:00:00.000Z");

        // Composer UI renders datetime-local input, refuses past schedule times, and disables Schedule
        const composerScene = yield* HtmlScene.make(App, {
          route: AppRoute.PublishNew({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish/new")));
        composerScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        composerScene
          .expect(Locator.attr("id", "composer-schedule-at"))
          .toHaveAttribute("type", "datetime-local");
        composerScene.type(Locator.attr("id", "composer-schedule-at"), "2020-01-01T09:00");
        composerScene.expect(Locator.text("Pick a time in the future.")).toExist();
        composerScene
          .expect(HtmlLocator.role("button", { name: "Schedule" }))
          .toHaveAttribute("aria-disabled", "true");

        // Verify Soonest first sorting ignores array insertion order and sorts by scheduledAt
        const unsortedPosts: readonly SamplePost[] = [
          {
            dayOfWeek: "Wed",
            draftPreservedOnFailure: false,
            failureReason: null,
            firstComment: "",
            id: "p_late",
            instagramFormat: "feed",
            linkedAdCampaignId: null,
            liveVerified: false,
            liveVerifiedNote: null,
            mediaIds: [],
            platforms: ["linkedin"],
            scheduledAt: "2027-03-10T15:00:00.000Z",
            scheduledAtLabel: "Wed, Mar 10 · 10:00",
            sortOrder: 1,
            status: "scheduled",
            text: "Later post",
            threadFollowUp: "",
            tiktokMode: "directPost",
            title: "March Post",
            xOverrideText: "",
          },
          {
            dayOfWeek: "Mon",
            draftPreservedOnFailure: false,
            failureReason: null,
            firstComment: "",
            id: "p_approved",
            instagramFormat: "feed",
            linkedAdCampaignId: null,
            liveVerified: false,
            liveVerifiedNote: null,
            mediaIds: [],
            platforms: ["linkedin"],
            scheduledAt: null,
            scheduledAtLabel: "Not scheduled",
            sortOrder: 2,
            status: "approved",
            text: "Ready for booking",
            threadFollowUp: "",
            tiktokMode: "directPost",
            title: "Approved Post",
            xOverrideText: "",
          },
          {
            dayOfWeek: "Mon",
            draftPreservedOnFailure: false,
            failureReason: null,
            firstComment: "",
            id: "p_early",
            instagramFormat: "feed",
            linkedAdCampaignId: null,
            liveVerified: false,
            liveVerifiedNote: null,
            mediaIds: [],
            platforms: ["linkedin"],
            scheduledAt: "2027-01-05T15:00:00.000Z",
            scheduledAtLabel: "Tue, Jan 5 · 10:00",
            sortOrder: 99,
            status: "scheduled",
            text: "Earlier post",
            threadFollowUp: "",
            tiktokMode: "directPost",
            title: "January Post",
            xOverrideText: "",
          },
        ];

        const PublishProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "PublishProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            publishView(h, {
              calendarRange: "week",
              composer: {
                connections: [sampleLinkedInConnection],
                draft: {
                  dayOfWeek: "Mon",
                  editingPostId: null,
                  firstComment: "",
                  instagramFormat: "feed",
                  mediaIds: [],
                  platforms: ["linkedin"],
                  scheduledAt: "2027-01-05T15:00:00.000Z",
                  scheduledAtLabel: "Tue, Jan 5 · 10:00",
                  scheduledAtLocal: "2027-01-05T10:00",
                  text: "",
                  threadFollowUp: "",
                  tiktokMode: "directPost",
                  title: "",
                  xLinkCapConfirmed: false,
                  xOverrideText: "",
                },
                mediaAssets: [],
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
                timeZone: "America/New_York",
                xLinkPostsBlockedOnCloud: true,
              },
              composerOpen: false,
              onBoostPost: () => ProbeMessage.Noop(),
              onChangePlatformFilter: () => ProbeMessage.Noop(),
              onChangeSearchQuery: () => ProbeMessage.Noop(),
              onChangeSort: () => ProbeMessage.Noop(),
              onChangeStatusFilter: () => ProbeMessage.Noop(),
              onClearFilters: ProbeMessage.Noop(),
              onCloseComposer: ProbeMessage.Noop(),
              onCloseMenus: ProbeMessage.Noop(),
              onCreateForDate: () => ProbeMessage.Noop(),
              onCreatePost: ProbeMessage.Noop(),
              onDeletePost: () => ProbeMessage.Noop(),
              onDuplicatePost: () => ProbeMessage.Noop(),
              onOpenPost: () => ProbeMessage.Noop(),
              onRetryFailedPost: () => ProbeMessage.Noop(),
              onSelectCalendarRange: () => ProbeMessage.Noop(),
              onSelectViewMode: () => ProbeMessage.Noop(),
              onToggleRowMenu: () => ProbeMessage.Noop(),
              reviewBatchActions: {
                onCopyLink: () => ProbeMessage.Noop(),
                onOpenPost: () => ProbeMessage.Noop(),
                onRetryDetail: () => ProbeMessage.Noop(),
                onRevoke: () => ProbeMessage.Noop(),
                onToggle: () => ProbeMessage.Noop(),
              },
              openRowMenuId: null,
              platformFilter: "all",
              posts: unsortedPosts,
              searchQuery: "",
              sort: "soonest",
              statusFilter: "all",
              timezone: "America/New_York",
              viewMode: "list",
            }),
        });

        const rendered = yield* HtmlServer.renderToHtml(PublishProbe, {});
        const janIndex = rendered.html.indexOf("January Post");
        const marIndex = rendered.html.indexOf("March Post");
        const approvedIndex = rendered.html.indexOf("Approved Post");
        assert.isAbove(janIndex, -1);
        assert.isBelow(janIndex, marIndex);
        assert.isBelow(marIndex, approvedIndex);
        assert.include(rendered.html, ">Approved<");
        assert.include(rendered.html, ">Schedule post<");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "transitions reviewed posts to approved (not scheduled) and keeps scheduled count honest",
    () =>
      Effect.gen(function* () {
        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

        story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        const beforeScheduledCount =
          story.model.snapshot.workspaces[0]?.posts.filter((post) => post.status === "scheduled")
            .length ?? 0;

        story.send(
          AppMessage.ReviewedPost({
            decision: "approved",
            postId: "post_story_reel",
          }),
        );

        const reviewedPost = story.model.snapshot.workspaces[0]?.posts.find(
          (post) => post.id === "post_story_reel",
        );
        assert.isDefined(reviewedPost);
        assert.equal(reviewedPost.status, "approved");

        const afterScheduledCount =
          story.model.snapshot.workspaces[0]?.posts.filter((post) => post.status === "scheduled")
            .length ?? 0;
        assert.equal(afterScheduledCount, beforeScheduledCount);

        // External review decision also transitions inReview -> approved (not scheduled)
        const snap2 = makeInitialWorkspaceSnapshot();
        const reviewStory = yield* Story.make(App, {
          route: AppRoute.Review({ params: { token: "wk_dec15_northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/review/wk_dec15_northstar")));
        reviewStory.loaded("persistedWorkspace", snap2);
        reviewStory.send(AppMessage.ChangedReviewerName({ name: "Dana Sterling" }));
        reviewStory.send(
          AppMessage.RecordedReviewDecision({
            decision: "approved",
            postId: "post_story_reel",
          }),
        );

        const extReviewed = reviewStory.model.snapshot.workspaces[0]?.posts.find(
          (post) => post.id === "post_story_reel",
        );
        assert.equal(extReviewed?.status, "approved");

        // Changing workspace timezone immediately updates displayed post labels and composer input
        story.send(AppMessage.ChangedWorkspaceTimezoneDraft({ timezone: "Asia/Tokyo" }));
        story.send(AppMessage.SavedWorkspaceTimezone());
        const carousel = story.model.snapshot.workspaces[0]?.posts.find(
          (post) => post.id === "post_launch_carousel",
        );
        assert.isDefined(carousel);
        // 2026-12-16T14:30:00.000Z in Asia/Tokyo (+09:00) is Wed, Dec 16 · 23:30
        expect(carousel.scheduledAtLabel).toBe("Wed, Dec 16 · 23:30");
        expect(utcToLocalDateTimeInput(carousel.scheduledAt, "Asia/Tokyo")).toBe(
          "2026-12-16T23:30",
        );
      }).pipe(Effect.scoped),
  );

  it("computes nextOpenQueueSlot across unsorted slots, occupied slots, 60s buffer, DST spring-forward gaps, and the 56-day lookahead", () => {
    // Empty slots -> null
    assert.isNull(nextOpenQueueSlot([], "America/New_York", [], Date.UTC(2027, 0, 11, 12, 0, 0)));

    // Invalid slot time is ignored safely
    assert.isNull(
      nextOpenQueueSlot(
        [{ dayOfWeek: 1, time: "99:99" }],
        "America/New_York",
        [],
        Date.UTC(2027, 0, 11, 12, 0, 0),
      ),
    );

    // Monday 2027-01-11 08:00 EST (13:00 UTC); unsorted Monday slots pick 09:00 before 14:00
    const mondayMorningMs = Date.UTC(2027, 0, 11, 13, 0, 0);
    const weeklySlots = [
      { dayOfWeek: 1, time: "14:00" },
      { dayOfWeek: 1, time: "09:00" },
      { dayOfWeek: 3, time: "12:00" },
    ];
    assert.equal(
      nextOpenQueueSlot(weeklySlots, "America/New_York", [null, undefined], mondayMorningMs),
      "2027-01-11T09:00",
    );

    // Occupied 09:00 EST (14:00 UTC) slot is skipped in favor of 14:00 EST
    assert.equal(
      nextOpenQueueSlot(
        weeklySlots,
        "America/New_York",
        ["2027-01-11T14:00:00.000Z"],
        mondayMorningMs,
      ),
      "2027-01-11T14:00",
    );

    // Already passed today (15:00 EST = 20:00 UTC) -> rolls forward to Wednesday 12:00
    assert.equal(
      nextOpenQueueSlot(weeklySlots, "America/New_York", [], Date.UTC(2027, 0, 11, 20, 0, 0)),
      "2027-01-13T12:00",
    );

    // 60-second buffer boundary: exact nowMs + 60_000 is skipped; nowMs + 60_001 is picked
    const slot0900Epoch = Date.UTC(2027, 0, 11, 14, 0, 0);
    assert.equal(
      nextOpenQueueSlot(weeklySlots, "America/New_York", [], slot0900Epoch - 60_000),
      "2027-01-11T14:00",
    );
    assert.equal(
      nextOpenQueueSlot(weeklySlots, "America/New_York", [], slot0900Epoch - 60_001),
      "2027-01-11T09:00",
    );

    // DST spring-forward gap in America/New_York: Sun 2027-03-14 02:30 -> 03:30 EDT (07:30 UTC)
    const dstSundayMorningMs = Date.UTC(2027, 2, 14, 6, 0, 0); // 01:00 EST
    const dstSlots = [{ dayOfWeek: 0, time: "02:30" }];
    assert.equal(
      nextOpenQueueSlot(dstSlots, "America/New_York", [], dstSundayMorningMs),
      "2027-03-14T02:30",
    );
    // If that resolved instant is occupied, skip cleanly to next Sunday
    assert.equal(
      nextOpenQueueSlot(
        dstSlots,
        "America/New_York",
        ["2027-03-14T07:30:00.000Z"],
        dstSundayMorningMs,
      ),
      "2027-03-21T02:30",
    );

    // DST fall-back overlap in America/New_York: Sun 2027-11-07 01:30 occurs twice; compatible picks earlier EDT (05:30 UTC)
    const dstFallMorningMs = Date.UTC(2027, 10, 7, 4, 0, 0); // 00:00 EDT
    const dstFallSlots = [{ dayOfWeek: 0, time: "01:30" }];
    assert.equal(
      nextOpenQueueSlot(dstFallSlots, "America/New_York", [], dstFallMorningMs),
      "2027-11-07T01:30",
    );
    assert.equal(
      nextOpenQueueSlot(
        dstFallSlots,
        "America/New_York",
        ["2027-11-07T05:30:00.000Z"],
        dstFallMorningMs,
      ),
      "2027-11-14T01:30",
    );

    // 56-day lookahead boundary: 7 occupied Mondays returns week 8; 8 occupied Mondays returns null
    const mondaySlot = [{ dayOfWeek: 1, time: "09:00" }];
    const eightMondayKeys = [
      "2027-01-11",
      "2027-01-18",
      "2027-01-25",
      "2027-02-01",
      "2027-02-08",
      "2027-02-15",
      "2027-02-22",
      "2027-03-01",
    ] as const;
    const eightMondays = eightMondayKeys.map((dateKey) =>
      localDateTimeInputToIsoUtc(`${dateKey}T09:00`, "America/New_York"),
    );
    assert.equal(
      nextOpenQueueSlot(mondaySlot, "America/New_York", eightMondays.slice(0, 7), mondayMorningMs),
      "2027-03-01T09:00",
    );
    assert.isNull(nextOpenQueueSlot(mondaySlot, "America/New_York", eightMondays, mondayMorningMs));
  });

  it.live(
    "renders 'Next queue slot' only when queue slots exist, applies the next open slot (ignoring the post being edited and non-scheduled posts), and shows an info toast when full",
    () =>
      Effect.gen(function* () {
        const makeScheduledPost = (
          id: string,
          {
            scheduledAt,
            status = "scheduled",
          }: { readonly scheduledAt: string; readonly status?: SamplePost["status"] | undefined },
        ): SamplePost => ({
          dayOfWeek: "Mon",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "",
          id,
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: [],
          platforms: ["linkedin"],
          scheduledAt,
          scheduledAtLabel: formatDateTimeInZone(scheduledAt, "America/New_York"),
          sortOrder: 1,
          status,
          text: `Post ${id}`,
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: `Post ${id}`,
          xOverrideText: "",
        });

        const hydrateStoryWorkspace = (
          story: { send: (msg: AppMessage) => void },
          workspace: (typeof emptySlotsSnap.workspaces)[number],
        ) => {
          story.send(
            AppMessage.WorkspaceHydratedRemote({
              error: null,
              failedSections: [],
              hydrationSeq: 0,
              loadedSections: ["posts", "queueSlots"],
              syncDrafts: false,
              workspace: {
                ...workspace,
                postsSynced: true,
                queueSlotsSynced: true,
              },
            }),
          );
        };

        const emptySlotsSnap = makeInitialWorkspaceSnapshot();
        const emptyFirstWs = emptySlotsSnap.workspaces[0];
        assert.isDefined(emptyFirstWs);
        const appNav = Router.navigable(AppRoute);

        // 1. Removing all queue slots in Publish -> Queue hides "Next queue slot" in the Composer
        const queueScene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({
            params: { workspace: "northstar" },
            search: { view: "queue" },
          }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish?view=queue")));
        queueScene.loaded("persistedWorkspace", emptySlotsSnap);
        queueScene.click(HtmlLocator.role("button", { name: "Remove Mon 09:00" }));
        queueScene.click(HtmlLocator.role("button", { name: "Remove Wed 12:00" }));
        queueScene.click(HtmlLocator.role("button", { name: "Remove Fri 14:15" }));
        queueScene.click(HtmlLocator.role("button", { name: "New post" }));
        queueScene.resolve(
          appNav.PublishNew.push({ params: { workspace: "northstar" } }),
          "navigated",
        );
        queueScene.subscription(
          "effect/ui/Router",
          AppMessage.ChangedRoute({
            route: AppRoute.PublishNew({ params: { workspace: "northstar" } }),
          }),
        );
        queueScene.expect(Locator.attr("id", "composer-schedule-at")).toExist();
        queueScene.expect(HtmlLocator.role("button", { name: "Next queue slot" })).toBeAbsent();

        // 2. When queue slots exist, clicking "Next queue slot" in the Composer applies the next open slot
        const nowMs = yield* Clock.currentTimeMillis;
        const sampleSlots = emptyFirstWs.queueSlots ?? [];
        const sampleTakenAt = emptyFirstWs.posts
          .filter((post) => post.status === "scheduled")
          .map((post) => post.scheduledAt);
        const expectedSampleNextLocal = nextOpenQueueSlot(
          sampleSlots,
          emptyFirstWs.timezone,
          sampleTakenAt,
          nowMs,
        );
        assert.isNotNull(expectedSampleNextLocal);

        const withSlotsScene = yield* HtmlScene.make(App, {
          route: AppRoute.PublishNew({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish/new")));
        withSlotsScene.loaded("persistedWorkspace", emptySlotsSnap);
        const nextSlotBtn = HtmlLocator.role("button", { name: "Next queue slot" });
        withSlotsScene.expect(nextSlotBtn).toExist();
        withSlotsScene.click(nextSlotBtn);
        withSlotsScene
          .expect(Locator.attr("id", "composer-schedule-at"))
          .toHaveValue(expectedSampleNextLocal);

        // 3. Story verification: skips scheduled slot (not draft) and editing a scheduled post does NOT treat its own slot as taken
        const slots = [
          { dayOfWeek: 1, time: "09:00" },
          { dayOfWeek: 3, time: "12:00" },
          { dayOfWeek: 5, time: "14:15" },
        ];
        const firstOpenLocal = nextOpenQueueSlot(slots, "America/New_York", [], nowMs);
        assert.isNotNull(firstOpenLocal);
        const firstOpenIso = localDateTimeInputToIsoUtc(firstOpenLocal, "America/New_York");
        assert.isNotNull(firstOpenIso);
        const secondOpenLocal = nextOpenQueueSlot(slots, "America/New_York", [firstOpenIso], nowMs);
        assert.isNotNull(secondOpenLocal);
        const secondOpenIso = localDateTimeInputToIsoUtc(secondOpenLocal, "America/New_York");
        assert.isNotNull(secondOpenIso);

        const occupiedWorkspace = {
          ...emptyFirstWs,
          posts: [
            makeScheduledPost("post_occupying_first", {
              scheduledAt: firstOpenIso,
              status: "scheduled",
            }),
            makeScheduledPost("post_draft_at_second", {
              scheduledAt: secondOpenIso,
              status: "draft",
            }),
          ],
          queueSlots: slots,
          timezone: "America/New_York",
        };

        const editStory = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));
        editStory.loaded("persistedWorkspace", emptySlotsSnap);
        hydrateStoryWorkspace(editStory, occupiedWorkspace);

        // New draft skips slot 1 (scheduled) and picks slot 2 (only occupied by a draft)
        editStory.send(AppMessage.OpenedNewPost());
        editStory.resolve(
          appNav.PublishNew.push({ params: { workspace: "northstar" } }),
          "navigated",
        );
        editStory.send(AppMessage.PickedNextQueueSlot());
        assert.equal(editStory.model.composerDraft.scheduledAtLocal, secondOpenLocal);
        assert.equal(editStory.model.composerDraft.scheduledAt, secondOpenIso);

        // Open post_occupying_first, move its schedule away, then click PickedNextQueueSlot -> picks its own slot
        editStory.send(AppMessage.OpenedPostInComposer({ postId: "post_occupying_first" }));
        editStory.resolve(
          appNav.PublishPost.push({
            params: { postId: "post_occupying_first", workspace: "northstar" },
          }),
          "navigated",
        );
        editStory.send(AppMessage.ChangedComposerScheduledAt({ value: "2028-06-15T16:00" }));
        editStory.send(AppMessage.PickedNextQueueSlot());

        const expectedFirstUtc = parseLocalDateTimeInput(firstOpenLocal, "America/New_York");
        assert.isNotNull(expectedFirstUtc);
        assert.equal(editStory.model.composerDraft.scheduledAtLocal, firstOpenLocal);
        assert.equal(editStory.model.composerDraft.scheduledAt, firstOpenIso);
        assert.equal(
          editStory.model.composerDraft.scheduledAtLabel,
          formatDateTimeInZone(expectedFirstUtc, "America/New_York"),
        );
        assert.equal(
          editStory.model.composerDraft.dayOfWeek,
          dayOfWeekInZone(expectedFirstUtc, "America/New_York"),
        );

        // 4. All queue slots occupied over the next 8 weeks -> shows info toast and leaves draft unchanged
        const singleSlot = [{ dayOfWeek: 1, time: "09:00" }];
        const filledIsos: string[] = [];
        for (let index = 0; index < 10; index += 1) {
          const next = nextOpenQueueSlot(singleSlot, "America/New_York", filledIsos, nowMs);
          if (next === null) {
            break;
          }
          const iso = localDateTimeInputToIsoUtc(next, "America/New_York");
          if (iso !== null) {
            filledIsos.push(iso);
          }
        }
        assert.isAtLeast(filledIsos.length, 7);
        assert.isNull(nextOpenQueueSlot(singleSlot, "America/New_York", filledIsos, nowMs));

        const fullWorkspace = {
          ...emptyFirstWs,
          posts: filledIsos.map((iso, index) =>
            makeScheduledPost(`post_full_${String(index)}`, {
              scheduledAt: iso,
              status: "scheduled",
            }),
          ),
          queueSlots: singleSlot,
          timezone: "America/New_York",
        };

        const fullStory = yield* Story.make(App, {
          route: AppRoute.PublishNew({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish/new")));
        fullStory.loaded("persistedWorkspace", emptySlotsSnap);
        hydrateStoryWorkspace(fullStory, fullWorkspace);
        fullStory.send(AppMessage.ChangedComposerScheduledAt({ value: "2028-06-15T16:00" }));
        fullStory.send(AppMessage.PickedNextQueueSlot());

        assert.equal(fullStory.model.composerDraft.scheduledAtLocal, "2028-06-15T16:00");
        const infoToast = fullStory.model.toasts.find(
          (toast) =>
            toast.tone === "info" && toast.title === "No free slot in the next eight weeks",
        );
        assert.isDefined(infoToast);
      }).pipe(Effect.scoped),
  );
});
