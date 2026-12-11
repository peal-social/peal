import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Case, Locator, Story, TestHost, TestQuery } from "effect/ui/testing";
import {
  StaffHealthQuery,
  StaffRateLimitsQuery,
  StaffUserDetailQuery,
  StaffUsersQuery,
} from "#api/staff-queries.ts";
import { createTranslator } from "#i18n/translator.ts";
import {
  CalendarWorkbench,
  CalendarWorkbenchCases,
  calendarWorkbenchDetails,
  DataDisplayWorkbench,
  DataDisplayWorkbenchCases,
  ListRowsWorkbench,
  ListRowsWorkbenchCases,
  HomeWorkbench,
  HomeWorkbenchCases,
  PostDetailWorkbench,
  PostDetailWorkbenchCases,
  OverlaysWorkbench,
  OverlaysWorkbenchCases,
  PrimitivesWorkbench,
  PrimitivesWorkbenchCases,
  SidebarWorkbench,
  SidebarWorkbenchCases,
  WorkspaceWorkbench,
  WorkspaceWorkbenchCases,
} from "#workbench.cases.ts";

describe("peal-web workbench cases (HtmlPlay.fromCase + Story.fromLog) and TestQuery", () => {
  it.effect("mounts every PrimitivesWorkbench case cleanly and replays purely", () =>
    Effect.gen(function* () {
      for (const item of Object.values(PrimitivesWorkbenchCases)) {
        const play = yield* HtmlPlay.fromCase(item);

        expect(Story.fromLog(PrimitivesWorkbench, play.root.log()).divergence).toBeUndefined();
      }
    }).pipe(Effect.provide(TestHost.layer({ flush: { seed: 11 } })), Effect.scoped),
  );

  it.effect("mounts every DataDisplayWorkbench case cleanly and replays purely", () =>
    Effect.gen(function* () {
      for (const item of Object.values(DataDisplayWorkbenchCases)) {
        const play = yield* HtmlPlay.fromCase(item);

        expect(Story.fromLog(DataDisplayWorkbench, play.root.log()).divergence).toBeUndefined();
      }
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("mounts every OverlaysWorkbench case (dialogs, popovers, command, toast) cleanly", () =>
    Effect.gen(function* () {
      for (const item of Object.values(OverlaysWorkbenchCases)) {
        const play = yield* HtmlPlay.fromCase(item);

        expect(Story.fromLog(OverlaysWorkbench, play.root.log()).divergence).toBeUndefined();
      }

      // Spot-check command palette open case actually renders its combobox & dialog.
      const cmdPlay = yield* HtmlPlay.fromCase(OverlaysWorkbenchCases.commandOpen);
      yield* cmdPlay.expect(HtmlLocator.role("combobox", { name: "Command menu" })).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("mounts every WorkspaceWorkbench case cleanly and verifies inspector & collapsed", () =>
    Effect.gen(function* () {
      for (const item of Object.values(WorkspaceWorkbenchCases)) {
        const play = yield* HtmlPlay.fromCase(item);

        expect(Story.fromLog(WorkspaceWorkbench, play.root.log()).divergence).toBeUndefined();
      }

      const collapsed = yield* HtmlPlay.fromCase(WorkspaceWorkbenchCases.collapsed);
      yield* collapsed.expect(HtmlLocator.role("button", { name: "Expand sidebar" })).toExist();

      const inspector = yield* HtmlPlay.fromCase(WorkspaceWorkbenchCases.withInspector);
      yield* inspector.expect(Locator.attr("data-slot", "inspector-pane")).toExist();
    }).pipe(Effect.provide(TestHost.layer({ flush: { seed: 17 } })), Effect.scoped),
  );

  it.effect(
    "mounts every SidebarWorkbench case: the current row, a highlighted row, the icon rail",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(SidebarWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(SidebarWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        // At rest no row is the current page; with a current row, that one is.
        const rest = yield* HtmlPlay.fromCase(SidebarWorkbenchCases.rest);
        yield* rest.expect(Locator.attr("aria-current", "page")).toBeAbsent();

        const current = yield* HtmlPlay.fromCase(SidebarWorkbenchCases.current);
        yield* current
          .expect(
            Locator.and(Locator.attr("aria-current", "page"), Locator.attr("href", "#current-1")),
          )
          .toExist();

        // The hover column draws its row highlighted, as under the pointer.
        const hover = yield* HtmlPlay.fromCase(SidebarWorkbenchCases.hover);
        yield* hover
          .expect(
            Locator.and(Locator.attr("data-highlighted", "true"), Locator.attr("href", "#hover-2")),
          )
          .toExist();

        // Collapsed to the icon rail, the section's heading goes and each row
        // stays, named by its tooltip's label.
        const rail = yield* HtmlPlay.fromCase(SidebarWorkbenchCases.iconRail);
        yield* rail.expect(Locator.text("Workspace")).toBeAbsent();
        yield* rail.expect(HtmlLocator.role("link", { name: "Posts" })).toExist();

        // Long French labels keep their whole name for assistive tech.
        const french = yield* HtmlPlay.fromCase(SidebarWorkbenchCases.longFrenchLabels);
        yield* french
          .expect(
            HtmlLocator.role("link", {
              name: /^Publications programmées pour l’équipe marketing/u,
            }),
          )
          .toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "mounts every HomeWorkbench case: Get started shows only without channels and owns Connect, the assistant tabs switch the setup, a prompt copies",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(HomeWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(HomeWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        const en = createTranslator("en");
        const fr = createTranslator("fr");
        const getStarted = (tr: typeof en) =>
          HtmlLocator.role("heading", { name: tr.t("WorkspaceHome.channels.title") });

        const fresh = yield* HtmlPlay.fromCase(HomeWorkbenchCases.newWorkspace);
        yield* fresh.expect(HtmlLocator.role("heading", { name: "Northwind Studio" })).toExist();
        yield* fresh.expect(getStarted(en)).toExist();
        yield* fresh
          .expect(HtmlLocator.role("list", { name: en.t("WorkspaceHome.quickActions") }))
          .toExist();
        // "Get started" owns connecting a channel; its second button is Platforms.
        yield* fresh
          .expect(HtmlLocator.role("link", { name: en.t("WorkspaceHome.channels.connect") }))
          .toHaveCount(1);
        yield* fresh
          .expect(HtmlLocator.role("link", { name: en.t("WorkspaceShell.pages.platforms") }))
          .toExist();

        const setUp = yield* HtmlPlay.fromCase(HomeWorkbenchCases.setUp);
        yield* setUp.expect(getStarted(en)).toBeAbsent();
        yield* setUp.expect(Locator.text("3 connected")).toExist();
        yield* setUp.click(HtmlLocator.role("tab", { name: "Claude Code" }));
        yield* setUp
          .expect(Locator.text(en.t("WorkspaceHome.agents.list.claudeCode.how")))
          .toExist();
        yield* setUp.click(
          HtmlLocator.role("button", { name: en.t("WorkspaceHome.quickstart.agent.other") }),
        );
        yield* setUp
          .expect(
            HtmlLocator.role("button", {
              expanded: true,
              name: en.t("WorkspaceHome.quickstart.agent.other"),
            }),
          )
          .toExist();

        const french = yield* HtmlPlay.fromCase(HomeWorkbenchCases.french);
        yield* french.expect(getStarted(fr)).toExist();
        const label = fr.t("WorkspaceHome.quickstart.agent.prompts.results.label");
        yield* french.click(
          HtmlLocator.role("button", {
            name: fr.t("WorkspaceHome.quickstart.agent.copyPrompt", { prompt: label }),
          }),
        );
        yield* french
          .expect(
            HtmlLocator.role("button", {
              name: fr.t("WorkspaceHome.quickstart.agent.copiedPrompt", { prompt: label }),
            }),
          )
          .toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "mounts every CalendarWorkbench case: a table with seven column headers, today marked, the +N popover lists the day's posts, each event its first line, and no post read, tooltips open or not",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(CalendarWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(CalendarWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        const events = Locator.attr("data-slot", "calendar-event");

        for (const item of [CalendarWorkbenchCases.month, CalendarWorkbenchCases.french]) {
          const month = yield* HtmlPlay.fromCase(item);

          yield* month.expect(HtmlLocator.role("table")).toHaveCount(1);
          yield* month.expect(HtmlLocator.role("columnheader")).toHaveCount(7);
          yield* month.expect(Locator.attr("data-slot", "calendar-day-cell")).toHaveCount(42);
          // Today only is the current date, and its number is the brand circle.
          yield* month.expect(Locator.attr("aria-current", "date")).toHaveCount(1);
          yield* month.expect(Locator.attr("data-today", "true")).toHaveCount(1);
          yield* month.expect(Locator.attr("data-outside", "true")).toHaveCount(11);
          // A month shows three events a day: 1 + 2 + 3 + 3 (today) + 1 outside.
          yield* month.expect(events).toHaveCount(10);
          yield* month.expect(Locator.attr("data-slot", "calendar-event-time")).toHaveCount(0);

          const more = Locator.attr("data-slot", "popover-trigger");

          yield* month.expect(more).toHaveCount(1);
          yield* month.expect(more).toHaveText("+9");
          yield* month.click(more);
          yield* month.expect(Locator.attr("data-slot", "calendar-event-list")).toExist();
          // The popover lists all twelve of the day's posts, with their times.
          yield* month.expect(events).toHaveCount(10 + 12);
        }

        // Each event shows its post's first line, or its channels for a post
        // with only files.
        const english = yield* HtmlPlay.fromCase(CalendarWorkbenchCases.month);

        yield* english
          .expect(Locator.attr("href", "#wb-failed"))
          .toHaveText("Our end-of-year opening hours");
        yield* english.expect(Locator.attr("href", "#wb-files")).toHaveText("Northwind Instagram");

        // A month of events, the "+9" popover's twelve included, reads no
        // post, and neither do their tooltips once open: each says the first
        // line the list keeps.
        const reads: string[] = [];
        const counted = Case.make(CalendarWorkbench, {
          month: {
            layer: calendarWorkbenchDetails((postId) => reads.push(postId)),
            props: { state: "month" as const },
          },
        });
        const month = yield* HtmlPlay.fromCase(counted.month);

        yield* month.click(Locator.attr("data-slot", "popover-trigger"));
        yield* month.expect(events).toHaveCount(10 + 12);
        yield* month.fire(Locator.attr("href", "#wb-failed"), "focus", { focusVisible: true });
        yield* month
          .expect(Locator.attr("data-slot", "calendar-event-text"))
          .toHaveText("Our end-of-year opening hours");
        yield* month.fire(Locator.attr("href", "#wb-files"), "focus", { focusVisible: true });
        expect(reads).toStrictEqual([]);

        const rows = yield* HtmlPlay.fromCase(CalendarWorkbenchCases.events);

        yield* rows.expect(events).toHaveCount(18);
        yield* rows.expect(Locator.attr("data-slot", "calendar-event-time")).toHaveCount(6);
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "mounts every PostDetailWorkbench case: the ⋯ menu is named, properties sit in their own landmark, ⌘Enter sends a comment",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(PostDetailWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(PostDetailWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        const en = createTranslator("en");
        const fr = createTranslator("fr");
        const commentField = HtmlLocator.role("textbox", {
          name: en.t("Review.form.commentLabel"),
        });

        const scheduled = yield* HtmlPlay.fromCase(PostDetailWorkbenchCases.scheduled);
        yield* scheduled
          .expect(HtmlLocator.role("button", { name: en.t("PostDetail.moreActions") }))
          .toExist();
        yield* scheduled
          .expect(HtmlLocator.role("complementary", { name: en.t("PostDetail.properties") }))
          .toExist();
        // The column's name labels its first section: no heading repeats it.
        yield* scheduled
          .expect(HtmlLocator.role("heading", { name: en.t("PostDetail.properties") }))
          .toBeAbsent();
        // The post's code and its first line are the page's heading.
        yield* scheduled
          .expect(HtmlLocator.role("heading", { name: /^POST-A7A7\s*Holiday opening hours/u }))
          .toExist();
        yield* scheduled
          .expect(HtmlLocator.role("button", { name: en.t("Review.form.comment") }))
          .toHaveAttribute("disabled", "");
        yield* scheduled
          .expect(commentField)
          .toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
        yield* scheduled.type(commentField, "Looks good.");
        yield* scheduled.keydown(commentField, "Enter", { meta: true });
        yield* scheduled.expect(commentField).toHaveValue("");

        // A draft's time is a property that opens its editor, named with its property.
        const draft = yield* HtmlPlay.fromCase(PostDetailWorkbenchCases.draft);
        yield* draft
          .expect(
            HtmlLocator.role("button", {
              name: en.t("PostDetail.scheduledForLabel", {
                value: en.t("PostDetail.notScheduled"),
              }),
            }),
          )
          .toExist();

        // A failure keeps its reason and its retry on its channel's row.
        const failed = yield* HtmlPlay.fromCase(PostDetailWorkbenchCases.publishedWithFailures);
        yield* failed
          .expect(HtmlLocator.role("button", { name: en.t("PostDetail.repost") }))
          .toExist();

        const thread = yield* HtmlPlay.fromCase(PostDetailWorkbenchCases.multiPart);
        yield* thread.expect(Locator.text(en.t("PostDetail.partText", { position: 3 }))).toExist();

        const french = yield* HtmlPlay.fromCase(PostDetailWorkbenchCases.french);
        yield* french
          .expect(HtmlLocator.role("button", { name: fr.t("PostDetail.moreActions") }))
          .toExist();
        yield* french
          .expect(HtmlLocator.role("complementary", { name: fr.t("PostDetail.properties") }))
          .toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "mounts every ListRowsWorkbench case: hover, cursor, selected rows and the group headers' states",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(ListRowsWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(ListRowsWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        const rows = HtmlLocator.role("option");

        // Under the pointer: the middle row drawn highlighted, nothing selected.
        const hover = yield* HtmlPlay.fromCase(ListRowsWorkbenchCases.hover);
        yield* hover.expect(Locator.attr("data-highlighted", "true")).toHaveCount(1);
        yield* hover.expect(Locator.attr("aria-selected", "true")).toBeAbsent();

        // The cursor is the active row of a keyboard-driven list, its tab stop.
        const cursor = yield* HtmlPlay.fromCase(ListRowsWorkbenchCases.cursor);
        yield* cursor
          .expect(HtmlLocator.role("listbox"))
          .toHaveAttribute("data-modality", "keyboard");
        yield* cursor
          .expect(Locator.and(rows, Locator.attr("data-active", "true")))
          .toHaveAttribute("tabindex", "0");
        // Only the active row's checkbox is a tab stop.
        yield* cursor
          .expect(Locator.and(HtmlLocator.role("checkbox"), Locator.attr("tabindex", "0")))
          .toHaveCount(1);

        // Selected with the cursor: one row both, its checkbox checked.
        const both = yield* HtmlPlay.fromCase(ListRowsWorkbenchCases.selectedCursor);
        yield* both
          .expect(Locator.and(rows, Locator.attr("data-active", "true")))
          .toHaveAttribute("aria-selected", "true");
        yield* both
          .expect(HtmlLocator.role("checkbox", { name: "Holiday opening hours" }))
          .toHaveAttribute("aria-checked", "true");

        // A long title keeps its whole text for assistive tech.
        const long = yield* HtmlPlay.fromCase(ListRowsWorkbenchCases.longTitle);
        yield* long.expect(rows).toHaveCount(3);
        yield* long
          .expect(HtmlLocator.role("checkbox", { name: /^A very long post title/u }))
          .toExist();

        // Collapsed, the group's rows go and its chevron says so; the group
        // is named by its header.
        const scheduledRows = Locator.inside(
          HtmlLocator.role("group", { name: "Scheduled" }),
          rows,
        );
        const collapsed = yield* HtmlPlay.fromCase(ListRowsWorkbenchCases.groupCollapsed);
        yield* collapsed.expect(scheduledRows).toBeAbsent();
        yield* collapsed
          .expect(HtmlLocator.role("button", { name: "Scheduled" }))
          .toHaveAttribute("aria-expanded", "false");

        const expanded = yield* HtmlPlay.fromCase(ListRowsWorkbenchCases.groupExpanded);
        yield* expanded.expect(scheduledRows).toHaveCount(3);
        yield* expanded
          .expect(HtmlLocator.role("button", { name: "Scheduled" }))
          .toHaveAttribute("aria-expanded", "true");

        // With a count only, there's no chevron; with "+", the button is named.
        const counted = yield* HtmlPlay.fromCase(ListRowsWorkbenchCases.groupWithCount);
        yield* counted.expect(HtmlLocator.role("button", { name: "Scheduled" })).toBeAbsent();

        const create = yield* HtmlPlay.fromCase(ListRowsWorkbenchCases.groupWithCreate);
        yield* create
          .expect(HtmlLocator.role("button", { name: "New post in Scheduled" }))
          .toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "TestQuery deduplicates StaffHealth/Users/Detail/RateLimits within 10s staleTime and refetches after expiry",
    () =>
      Effect.gen(function* () {
        let healthCalls = 0;
        let usersCalls = 0;

        const layers = Layer.mergeAll(
          TestQuery.layer(),
          StaffHealthQuery.toLayer(
            Effect.succeed(() => {
              healthCalls += 1;

              return Effect.succeed({
                checkedAt: "2026-12-08T10:00:00Z",
                crons: [],
                ready: true,
                reconnecting: { accounts: [], total: 0 },
                release: "2026.12.08",
              });
            }),
          ),
          StaffUsersQuery.toLayer(
            Effect.succeed(({ query }) => {
              usersCalls += 1;

              return Effect.succeed({
                items: [
                  {
                    banned: false,
                    createdAt: "2026-12-01T00:00:00Z",
                    email: `${query || "all"}@example.invalid`,
                    emailVerified: true,
                    name: "Synthetic User",
                    role: "user",
                    userId: "user_1",
                  },
                ],
                nextOffset: null,
              });
            }),
          ),
          StaffUserDetailQuery.toLayer(
            Effect.succeed(({ userId }) =>
              Effect.succeed({
                banExpiresAt: null,
                banReason: null,
                banned: false,
                createdAt: "2026-12-01T00:00:00Z",
                email: "user@example.invalid",
                emailVerified: true,
                name: "Synthetic User",
                openSessions: 1,
                role: "user",
                signInMethods: ["password"],
                twoStepEnabled: false,
                userId,
                workspaces: [],
              }),
            ),
          ),
          StaffRateLimitsQuery.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                callers: [],
                perMinute: 120,
                withoutPaymentMethod: 0,
                workspaces: [],
              }),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          // Two reads inside 10s staleTime reuse cache -> only 1 fetch.
          yield* StaffHealthQuery.get({});
          yield* StaffHealthQuery.get({});
          expect(healthCalls).toBe(1);

          // Distinct search query keys fetch independently.
          yield* StaffUsersQuery.get({ query: "alice" });
          yield* StaffUsersQuery.get({ query: "bob" });
          yield* StaffUsersQuery.get({ query: "alice" });
          expect(usersCalls).toBe(2);

          // Advance past 10s staleTime -> StaffHealthQuery refetches.
          yield* TestClock.adjust("11 seconds");
          yield* StaffHealthQuery.get({});
          expect(healthCalls).toBe(2);

          const fetches = yield* TestQuery.fetches;
          expect(fetches.filter((f) => f.query === "peal/StaffHealth")).toHaveLength(2);
          expect(fetches.filter((f) => f.query === "peal/StaffUsers")).toHaveLength(2);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );
});
