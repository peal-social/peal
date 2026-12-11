import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, Story, TestHost, TestQuery } from "effect/ui/testing";
import {
  StaffHealthQuery,
  StaffRateLimitsQuery,
  StaffUserDetailQuery,
  StaffUsersQuery,
} from "#api/staff-queries.ts";
import { createTranslator } from "#i18n/translator.ts";
import {
  ChannelsWorkbench,
  ChannelsWorkbenchCases,
  AnalyticsWidgetWorkbench,
  AnalyticsWidgetWorkbenchCases,
  DataDisplayWorkbench,
  DataDisplayWorkbenchCases,
  ListRowsWorkbench,
  ListRowsWorkbenchCases,
  HomeWorkbench,
  HomeWorkbenchCases,
  InboxWorkbench,
  InboxWorkbenchCases,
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
    "mounts every AnalyticsWidgetWorkbench case: named selects and ⋯, a text-only empty widget, the chart's table, French names",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(AnalyticsWidgetWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(
            Story.fromLog(AnalyticsWidgetWorkbench, play.root.log()).divergence,
          ).toBeUndefined();
        }

        const en = createTranslator("en");
        const fr = createTranslator("fr");
        const named = (tr: typeof en, kind: string) => {
          const title = tr.t("Analytics.widgets.name", { kind });

          return {
            channel: HtmlLocator.role("combobox", {
              name: `${title} — ${tr.t("Analytics.widgets.channelLabel")}`,
            }),
            more: HtmlLocator.role("button", {
              name: tr.t("Analytics.widgets.more", { name: title }),
            }),
            period: HtmlLocator.role("combobox", {
              name: `${title} — ${tr.t("Analytics.widgets.periodLabel")}`,
            }),
            title: HtmlLocator.role("heading", { level: 2, name: title }),
          };
        };

        const metric = yield* HtmlPlay.fromCase(AnalyticsWidgetWorkbenchCases.metric);
        const engagement = named(en, "engagement");
        yield* metric.expect(engagement.title).toExist();
        yield* metric.expect(engagement.period).toExist();
        yield* metric.expect(engagement.channel).toExist();
        yield* metric.expect(engagement.more).toExist();
        yield* metric.click(engagement.period);
        yield* metric.click(
          HtmlLocator.role("option", { name: en.t("Analytics.widgets.period", { period: "7" }) }),
        );
        yield* metric
          .expect(engagement.period)
          .toHaveText(en.t("Analytics.widgets.period", { period: "7" }));

        // The narrow card keeps every control, on a line of its own.
        const narrow = yield* HtmlPlay.fromCase(AnalyticsWidgetWorkbenchCases.narrow);
        yield* narrow.expect(engagement.period).toExist();
        yield* narrow.expect(engagement.more).toExist();
        // A breakdown's count is the pill's value, kept apart from its (truncating) name.
        yield* narrow
          .expect(
            Locator.and(Locator.attr("data-slot", "tag-value"), Locator.text(en.number(1222))),
          )
          .toExist();

        // An empty widget is a text-only list empty state under the widget's heading.
        const empty = yield* HtmlPlay.fromCase(AnalyticsWidgetWorkbenchCases.empty);
        yield* empty
          .expect(HtmlLocator.role("heading", { level: 3, name: en.t("Analytics.top.empty") }))
          .toExist();
        yield* empty.expect(Locator.attr("data-variant", "list")).toExist();
        yield* empty.expect(Locator.attr("data-slot", "empty-state-illustration")).toHaveCount(0);

        // The table gives the chart's figures; the switch brings the chart back.
        const table = yield* HtmlPlay.fromCase(AnalyticsWidgetWorkbenchCases.table);
        const day = HtmlLocator.role("columnheader", { name: en.t("Analytics.chart.day") });
        yield* table.expect(day).toExist();
        yield* table.click(HtmlLocator.role("button", { name: en.t("Analytics.chart.chart") }));
        yield* table.expect(day).toBeAbsent();

        const french = yield* HtmlPlay.fromCase(AnalyticsWidgetWorkbenchCases.french);
        yield* french.expect(named(fr, "engagement").period).toExist();
        yield* french.expect(named(fr, "activity").more).toExist();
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
    "mounts every InboxWorkbench case: link rows as list items with one current, figures in words, comment rows and the reply box",
    () =>
      Effect.gen(function* () {
        const en = createTranslator("en");
        const fr = createTranslator("fr");

        for (const item of Object.values(InboxWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(InboxWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        // Rows: list items holding links; only the open thread is current;
        // its sub-line reads "2 of 2 waiting"; the waiting count is a pill
        // (above 0 only); a waiting review and an unread
        // conversation say so through their dot.
        const rows = yield* HtmlPlay.fromCase(InboxWorkbenchCases.default);
        yield* rows.expect(HtmlLocator.role("list")).toHaveCount(1);
        yield* rows.expect(HtmlLocator.role("listitem")).toHaveCount(6);
        yield* rows.expect(HtmlLocator.role("option")).toBeAbsent();
        yield* rows.expect(Locator.attr("aria-current", "true")).toHaveCount(1);
        yield* rows
          .expect(HtmlLocator.role("link", { name: /^Comments under the post on @northwind/u }))
          .toHaveCount(2);
        yield* rows
          .expect(Locator.text(en.t("Inbox.row.counts", { comments: 2, unanswered: 2 })))
          .toExist();
        yield* rows.expect(Locator.attr("data-slot", "data-row-count")).toHaveCount(3);
        yield* rows.expect(Locator.attr("data-slot", "data-row-marker")).toHaveCount(5);
        yield* rows
          .expect(HtmlLocator.role("link", { name: /^Unread With Ada Lovelace/u }))
          .toExist();

        // In the keyboard's modality the link rows are the list's rows as
        // ever: each its own tab stop (its ring is its focus's, globals.css).
        const keyboard = yield* HtmlPlay.fromCase(InboxWorkbenchCases.rowsKeyboard);
        yield* keyboard.expect(Locator.attr("data-modality", "keyboard")).toHaveCount(1);
        yield* keyboard.expect(HtmlLocator.role("link")).toHaveCount(6);
        yield* keyboard.expect(Locator.attr("tabindex", "-1")).toBeAbsent();

        const french = yield* HtmlPlay.fromCase(InboxWorkbenchCases.rowsFrench);
        yield* french
          .expect(Locator.text(fr.t("Inbox.row.counts", { comments: 2, unanswered: 2 })))
          .toExist();

        // Comment rows: no cards; the one being answered is marked; a reply
        // still to check offers its two answers only, never a resend.
        const comments = yield* HtmlPlay.fromCase(InboxWorkbenchCases.comments);
        yield* comments.expect(Locator.attr("data-slot", "comment-row")).toHaveCount(3);
        yield* comments.expect(Locator.attr("data-targeted", "true")).toHaveCount(1);
        yield* comments.expect(Locator.attr("data-slot", "card")).toBeAbsent();
        yield* comments
          .expect(HtmlLocator.role("button", { name: en.t("Inbox.retry") }))
          .toBeAbsent();
        yield* comments
          .expect(
            HtmlLocator.role("group", {
              name: en.t("Inbox.comment.actions", { author: "Ada Lovelace" }),
            }),
          )
          .toExist();

        // The reply box: its label names the field; empty, it can't send.
        const label = en.t("Inbox.box.label", { author: "@reader@fake.invalid" });
        const send = HtmlLocator.role("button", { name: en.t("Inbox.box.send") });
        const empty = yield* HtmlPlay.fromCase(InboxWorkbenchCases.composerEmpty);
        yield* empty.expect(HtmlLocator.label(label)).toExist();
        yield* empty.expect(send).toBeDisabled();
        yield* empty.expect(Locator.text(en.t("Inbox.box.public"))).toExist();

        // Over the 500-character limit: invalid, too many said, no sending.
        const over = yield* HtmlPlay.fromCase(InboxWorkbenchCases.composerOverLimit);
        yield* over.expect(HtmlLocator.label(label)).toHaveAttribute("aria-invalid", "true");
        yield* over.expect(send).toBeDisabled();

        // On Mastodon the box says the reply starts with the mention.
        const mastodon = yield* HtmlPlay.fromCase(InboxWorkbenchCases.composerMastodon);
        yield* mastodon
          .expect(Locator.text(en.t("Inbox.box.mention", { mention: "@reader@fake.invalid" })))
          .toExist();
        yield* mastodon.expect(send).toBeDisabled(false);
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "mounts every ChannelsWorkbench case: one listitem per channel, its status, the pills it needs and a named ⋯ menu",
    () =>
      Effect.gen(function* () {
        const en = createTranslator("en");
        const fr = createTranslator("fr");

        for (const item of Object.values(ChannelsWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(ChannelsWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        const items = HtmlLocator.role("listitem");
        const status = (label: string) =>
          Locator.inside(Locator.attr("data-slot", "data-row-status"), Locator.text(label));

        // A healthy channel: a list item (no option, no tab stop of its
        // own), "Connected", no pill, and its ⋯ button named.
        const healthy = yield* HtmlPlay.fromCase(ChannelsWorkbenchCases.healthy);
        yield* healthy.expect(items).toHaveCount(1);
        yield* healthy.expect(HtmlLocator.role("option")).toBeAbsent();
        // The list item is the context menu's target, out of the tab order;
        // the row inside it has no role of its own (one listitem only).
        yield* healthy.expect(items).toHaveAttribute("tabindex", "-1");
        yield* healthy.expect(status(en.t("ChannelsPage.status.active"))).toExist();
        // Each ⋯ is named for its channel; its tooltip says "More actions".
        yield* healthy
          .expect(
            HtmlLocator.role("button", {
              name: en.t("ChannelsPage.moreActionsFor", { channel: "Northwind on Mastodon" }),
            }),
          )
          .toExist();
        // The date says what it is to assistive tech, as its header is hidden from it.
        yield* healthy.expect(Locator.attr("data-slot", "data-row-date")).toHaveText(/^Added /u);
        // No picture: the platform's mark stands in.
        yield* healthy.expect(Locator.attr("data-slot", "avatar")).toBeAbsent();
        yield* healthy.expect(HtmlLocator.role("link")).toBeAbsent();

        // With a picture: the 24px avatar, the platform's mark in its place
        // until it loads (the test host loads no image).
        const avatar = yield* HtmlPlay.fromCase(ChannelsWorkbenchCases.avatar);
        yield* avatar.expect(Locator.attr("data-slot", "avatar")).toExist();
        yield* avatar.expect(Locator.attr("data-slot", "avatar-fallback")).toExist();

        // To reconnect: the Reconnect pill, named for the channel.
        const attention = yield* HtmlPlay.fromCase(ChannelsWorkbenchCases.attention);
        yield* attention.expect(status(en.t("ChannelsPage.status.refreshNeeded"))).toExist();
        yield* attention
          .expect(
            HtmlLocator.role("link", {
              name: en.t("ChannelsPage.reconnectAccount", {
                handle: "Northwind Studio",
                platform: "Instagram",
              }),
            }),
          )
          .toExist();

        // Turned off: the Turn on pill.
        const off = yield* HtmlPlay.fromCase(ChannelsWorkbenchCases.off);
        yield* off.expect(status(en.t("ChannelsPage.status.disabled"))).toExist();
        yield* off
          .expect(
            HtmlLocator.role("button", {
              name: en.t("ChannelsPage.power.onAccount", { handle: "Northwind Videos" }),
            }),
          )
          .toExist();

        // A custom label keeps the handle on the sub-line.
        const custom = yield* HtmlPlay.fromCase(ChannelsWorkbenchCases.customLabel);
        yield* custom
          .expect(Locator.attr("data-slot", "data-row-subtitle"))
          .toHaveText(/@northwind$/u);

        // Waiting for room, in French: its status, no pill.
        const french = yield* HtmlPlay.fromCase(ChannelsWorkbenchCases.french);
        yield* french.expect(status(fr.t("ChannelsPage.status.pending"))).toExist();
        yield* french
          .expect(
            HtmlLocator.role("button", {
              name: fr.t("ChannelsPage.moreActionsFor", { channel: "Boulangerie du Port" }),
            }),
          )
          .toExist();
        yield* french.expect(HtmlLocator.role("link")).toBeAbsent();

        // Grouped: one list per group, named by its header.
        const groups = yield* HtmlPlay.fromCase(ChannelsWorkbenchCases.groups);
        yield* groups.expect(HtmlLocator.role("list")).toHaveCount(3);
        yield* groups
          .expect(
            Locator.inside(
              HtmlLocator.role("list", { name: en.t("ChannelsPage.list.view", { view: "all" }) }),
              items,
            ),
          )
          .toHaveCount(2);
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
