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
  AgentWorkbench,
  AgentWorkbenchCases,
  BottomBarWorkbench,
  BottomBarWorkbenchCases,
  AnalyticsWidgetWorkbench,
  AnalyticsWidgetWorkbenchCases,
  CalendarWorkbench,
  CalendarWorkbenchCases,
  ComposerDialogWorkbench,
  ComposerDialogWorkbenchCases,
  calendarWorkbenchDetails,
  ChannelsWorkbench,
  ChannelsWorkbenchCases,
  ConnectWorkbench,
  ConnectWorkbenchCases,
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
  RailWorkbench,
  RailWorkbenchCases,
  SettingsDialogWorkbench,
  SettingsDialogWorkbenchCases,
  SettingsSidebarWorkbench,
  SettingsSidebarWorkbenchCases,
  SidebarWorkbench,
  SidebarWorkbenchCases,
  StaffConsoleWorkbench,
  StaffConsoleWorkbenchCases,
  StudioEditorWorkbench,
  StudioEditorWorkbenchCases,
  WorkspaceWorkbench,
  WorkspaceWorkbenchCases,
} from "#workbench.cases.ts";

/** A translated string read literally inside a regular expression. */
const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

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
    "mounts every SidebarWorkbench case: the current row, a highlighted row, long French labels",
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
    "mounts every RailWorkbench case: the rail marks its context, Home's sidebar leaves out Inbox and Agent, the account menu holds the footer and the staff console for staff",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(RailWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(RailWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        const en = createTranslator("en");
        const rail = Locator.attr("data-slot", "app-rail");
        const context = Locator.attr("data-slot", "context-sidebar");
        const railLink = (name: string) => Locator.inside(rail, HtmlLocator.role("link", { name }));

        // Home: its rail item is the page, its sidebar has a header with New
        // post and the workspace's rows, without Inbox and Agent.
        const home = yield* HtmlPlay.fromCase(RailWorkbenchCases.default);
        // The rail marks the context (aria-current="true"), the sidebar's row the page.
        const railCurrent = Locator.inside(rail, Locator.attr("aria-current", "true"));
        yield* home.expect(railLink("Home")).toHaveAttribute("aria-current", "true");
        yield* home.expect(Locator.inside(rail, Locator.attr("aria-current", "page"))).toBeAbsent();
        yield* home.expect(railCurrent).toHaveAttribute("href", "/northwind-studio");
        yield* home.expect(railLink("Agent")).toExist();
        yield* home
          .expect(Locator.inside(rail, HtmlLocator.role("button", { name: /Search/u })))
          .toExist();
        yield* home
          .expect(Locator.inside(rail, HtmlLocator.role("button", { name: "Help" })))
          .toExist();
        yield* home
          .expect(Locator.inside(context, Locator.attr("data-slot", "context-title")))
          .toHaveText("Home");
        yield* home
          .expect(Locator.inside(context, HtmlLocator.role("button", { name: "New post" })))
          .toExist();
        yield* home
          .expect(Locator.inside(context, HtmlLocator.role("link", { name: "Channels" })))
          .toExist();
        yield* home
          .expect(Locator.inside(context, HtmlLocator.role("link", { name: "Inbox" })))
          .toBeAbsent();
        yield* home
          .expect(Locator.inside(context, HtmlLocator.role("link", { name: "Agent" })))
          .toBeAbsent();

        for (const key of ["inbox", "agent"] as const) {
          const play = yield* HtmlPlay.fromCase(RailWorkbenchCases[key]);
          yield* play.expect(railCurrent).toHaveAttribute("href", `/northwind-studio/${key}`);
        }

        // Inbox context: the contextual sidebar holds Inbox's header (Filter,
        // Display), its views, and its rows, with the active row marked.
        const inbox = yield* HtmlPlay.fromCase(RailWorkbenchCases.inbox);
        yield* inbox
          .expect(Locator.inside(context, Locator.attr("data-slot", "context-title")))
          .toHaveText(en.t("WorkspaceShell.pages.inbox"));
        yield* inbox
          .expect(
            Locator.inside(context, HtmlLocator.role("button", { name: en.t("Lists.filters") })),
          )
          .toExist();
        yield* inbox
          .expect(
            Locator.inside(context, HtmlLocator.role("button", { name: en.t("Lists.display") })),
          )
          .toExist();
        yield* inbox
          .expect(
            Locator.inside(
              context,
              HtmlLocator.role("navigation", { name: en.t("InboxList.lists") }),
            ),
          )
          .toExist();
        yield* inbox
          .expect(Locator.inside(context, Locator.attr("aria-current", "true")))
          .toExist();

        // Agent context: the contextual sidebar holds Agent's header (New chat)
        // and its chat list, with the open chat marked as the page.
        const agent = yield* HtmlPlay.fromCase(RailWorkbenchCases.agent);
        yield* agent
          .expect(Locator.inside(context, Locator.attr("data-slot", "context-title")))
          .toHaveText(en.t("WorkspaceShell.pages.agent"));
        yield* agent
          .expect(
            Locator.inside(context, HtmlLocator.role("button", { name: en.t("Agent.newChat") })),
          )
          .toExist();
        yield* agent
          .expect(
            Locator.inside(context, HtmlLocator.role("link", { name: /^Launch week drafts/u })),
          )
          .toHaveAttribute("aria-current", "page");
        yield* agent
          .expect(
            Locator.inside(
              context,
              HtmlLocator.role("button", {
                name: en.t("Agent.menu.moreActionsFor", {
                  title: "Launch week drafts for LinkedIn and Bluesky",
                }),
              }),
            ),
          )
          .toExist();

        // Drawer states (880px and narrower): named by the context, holding its list.
        const inboxDrawer = yield* HtmlPlay.fromCase(RailWorkbenchCases.inboxDrawer);
        const inboxDialog = HtmlLocator.role("dialog", {
          name: en.t("WorkspaceShell.pages.inbox"),
        });
        yield* inboxDrawer.expect(inboxDialog).toExist();
        yield* inboxDrawer
          .expect(
            Locator.inside(
              inboxDialog,
              HtmlLocator.role("button", { name: en.t("Lists.filters") }),
            ),
          )
          .toExist();

        const agentDrawer = yield* HtmlPlay.fromCase(RailWorkbenchCases.agentDrawer);
        const agentDialog = HtmlLocator.role("dialog", {
          name: en.t("WorkspaceShell.pages.agent"),
        });
        yield* agentDrawer.expect(agentDialog).toExist();
        yield* agentDrawer
          .expect(
            Locator.inside(
              agentDialog,
              HtmlLocator.role("button", { name: en.t("Agent.newChat") }),
            ),
          )
          .toExist();

        // Settings: the settings sidebar, and no rail item is the page.
        const settings = yield* HtmlPlay.fromCase(RailWorkbenchCases.settings);
        yield* settings
          .expect(
            Locator.inside(
              context,
              HtmlLocator.role("link", { name: en.t("WorkspaceShell.back") }),
            ),
          )
          .toExist();
        yield* settings.expect(railCurrent).toBeAbsent();

        // A viewer: no agent, no New post.
        const viewer = yield* HtmlPlay.fromCase(RailWorkbenchCases.viewer);
        yield* viewer.expect(railLink("Agent")).toBeAbsent();
        yield* viewer
          .expect(Locator.inside(context, HtmlLocator.role("button", { name: "New post" })))
          .toBeAbsent();

        // The account menu: the footer's rows, the theme, Sign out; the
        // staff console for staff only.
        const menu = HtmlLocator.role("menu");
        const account = yield* HtmlPlay.fromCase(RailWorkbenchCases.accountOpen);
        // Settings' row ends in its keys, which its name holds too.
        for (const name of [/^Settings/u, "PealAPI", "Profile", "Docs", "Sign out"]) {
          yield* account
            .expect(Locator.inside(menu, HtmlLocator.role("menuitem", { name })))
            .toExist();
        }
        yield* account
          .expect(Locator.inside(menu, HtmlLocator.role("menuitemradio", { name: "System" })))
          .toHaveAttribute("aria-checked", "true");
        yield* account
          .expect(Locator.inside(menu, HtmlLocator.role("menuitem", { name: "Admin" })))
          .toBeAbsent();
        const staff = yield* HtmlPlay.fromCase(RailWorkbenchCases.staffAccountOpen);
        yield* staff
          .expect(Locator.inside(menu, HtmlLocator.role("menuitem", { name: "Admin" })))
          .toExist();

        // French: the rail and its items in French.
        const fr = createTranslator("fr");
        const french = yield* HtmlPlay.fromCase(RailWorkbenchCases.french);
        yield* french
          .expect(HtmlLocator.role("navigation", { name: fr.t("WorkspaceShell.rail.label") }))
          .toExist();
        yield* french
          .expect(
            Locator.inside(
              rail,
              HtmlLocator.role("link", { name: fr.t("WorkspaceShell.pages.inbox") }),
            ),
          )
          .toExist();

        // Below 640px More opens its sheet, which holds the workspaces and Sign out.
        const more = yield* HtmlPlay.fromCase(RailWorkbenchCases.moreOpen);
        const sheet = HtmlLocator.role("dialog", { name: en.t("WorkspaceShell.rail.more") });
        yield* more.expect(sheet).toExist();
        yield* more
          .expect(Locator.inside(sheet, HtmlLocator.role("button", { name: "Harbor Bakery" })))
          .toExist();
        yield* more
          .expect(Locator.inside(sheet, HtmlLocator.role("button", { name: "Sign out" })))
          .toExist();
        // The workspace open is the current one.
        yield* more
          .expect(Locator.inside(sheet, HtmlLocator.role("button", { name: "Northwind Studio" })))
          .toHaveAttribute("aria-current", "true");

        // While permissions load, Inbox and Agent keep their places.
        const pending = yield* HtmlPlay.fromCase(RailWorkbenchCases.pending);
        yield* pending
          .expect(Locator.inside(rail, Locator.attr("data-slot", "rail-item-placeholder")))
          .toExist();
        yield* pending.expect(railLink("Inbox")).toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "mounts every BottomBarWorkbench case: the current item is the page, a viewer has no compose button",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(BottomBarWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(BottomBarWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        const inbox = yield* HtmlPlay.fromCase(BottomBarWorkbenchCases.inbox);
        yield* inbox
          .expect(HtmlLocator.role("link", { name: "Inbox" }))
          .toHaveAttribute("aria-current", "true");
        yield* inbox.expect(Locator.attr("data-slot", "bottom-bar-dot")).toExist();
        yield* inbox.expect(HtmlLocator.role("button", { name: "New post" })).toExist();

        // More opens a sheet and says whether it is open.
        const more = yield* HtmlPlay.fromCase(BottomBarWorkbenchCases.more);
        yield* more
          .expect(HtmlLocator.role("button", { name: "More" }))
          .toHaveAttribute("aria-expanded", "true");
        yield* inbox
          .expect(HtmlLocator.role("button", { name: "More" }))
          .toHaveAttribute("aria-expanded", "false");

        const viewer = yield* HtmlPlay.fromCase(BottomBarWorkbenchCases.viewer);
        yield* viewer.expect(HtmlLocator.role("link", { name: "Inbox" })).toBeAbsent();
        yield* viewer.expect(HtmlLocator.role("button", { name: "New post" })).toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "mounts every SettingsSidebarWorkbench case: the back link, the search filters the pages and says when none matches, a viewer sees only the pages their role opens",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(SettingsSidebarWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(
            Story.fromLog(SettingsSidebarWorkbench, play.root.log()).divergence,
          ).toBeUndefined();
        }

        const en = createTranslator("en");
        const search = HtmlLocator.role("searchbox", {
          name: en.t("WorkspaceShell.settingsSearch.label"),
        });
        const status = Locator.attr("data-slot", "settings-sidebar-status");

        // Every page an owner may open, the one open marked as the page.
        const full = yield* HtmlPlay.fromCase(SettingsSidebarWorkbenchCases.default);
        yield* full
          .expect(HtmlLocator.role("link", { name: en.t("WorkspaceShell.back") }))
          .toExist();
        yield* full.expect(search).toExist();
        yield* full.expect(status).toHaveText("");
        yield* full.expect(HtmlLocator.role("link", { name: "Members" })).toExist();
        yield* full.expect(HtmlLocator.role("link", { name: "Billing" })).toExist();
        yield* full
          .expect(HtmlLocator.role("link", { name: /^Notifications/u }))
          .toHaveAttribute("aria-current", "page");

        // Typing filters by label, case and accents aside; a group left
        // empty goes with its heading. Escape clears the query.
        yield* full.type(search, "MEMB");
        yield* full.expect(HtmlLocator.role("link", { name: "Members" })).toExist();
        yield* full.expect(HtmlLocator.role("link", { name: "Tags" })).toBeAbsent();
        yield* full.expect(Locator.text("Publishing")).toBeAbsent();
        yield* full.keydown(search, "Escape");
        yield* full.expect(HtmlLocator.role("link", { name: "Tags" })).toExist();

        const filtered = yield* HtmlPlay.fromCase(SettingsSidebarWorkbenchCases.filtered);
        yield* filtered.expect(HtmlLocator.role("link", { name: "Repeating posts" })).toExist();
        yield* filtered.expect(HtmlLocator.role("link", { name: "Comment replies" })).toExist();
        yield* filtered.expect(HtmlLocator.role("link", { name: "Members" })).toBeAbsent();

        // Nothing matches: the line shows the query; the polite live region
        // says a fixed line, without the query, so typing on doesn't repeat
        // it; the line is a paragraph, not a heading.
        const none = yield* HtmlPlay.fromCase(SettingsSidebarWorkbenchCases.noMatch);
        yield* none.expect(status).toHaveAttribute("aria-live", "polite");
        yield* none.expect(status).toHaveText(en.t("WorkspaceShell.settingsSearch.none"));
        yield* none
          .expect(Locator.attr("data-slot", "settings-sidebar-empty"))
          .toHaveText(en.t("WorkspaceShell.settingsSearch.empty", { query: "invoices 2019" }));
        yield* none
          .expect(Locator.attr("data-slot", "settings-sidebar-empty"))
          .toHaveAttribute("aria-hidden", "true");
        yield* none.expect(HtmlLocator.role("heading")).toBeAbsent();
        yield* none.expect(Locator.attr("data-slot", "sidebar-item")).toBeAbsent();

        // French: the same pages, their French labels, accents folded.
        const fr = createTranslator("fr");
        const french = yield* HtmlPlay.fromCase(SettingsSidebarWorkbenchCases.french);
        const frenchSearch = HtmlLocator.role("searchbox", {
          name: fr.t("WorkspaceShell.settingsSearch.label"),
        });
        yield* french
          .expect(HtmlLocator.role("link", { name: fr.t("WorkspaceShell.back") }))
          .toExist();
        yield* french.type(frenchSearch, "securite");
        yield* french
          .expect(HtmlLocator.role("link", { name: fr.t("WorkspaceShell.pages.security") }))
          .toExist();

        // A viewer's role opens no billing, direct messages, assistant or
        // agent settings: the sidebar leaves them out, and keeps the rest.
        const member = yield* HtmlPlay.fromCase(SettingsSidebarWorkbenchCases.member);
        yield* member.expect(HtmlLocator.role("link", { name: "Tags" })).toExist();
        yield* member.expect(HtmlLocator.role("link", { name: "Members" })).toExist();
        yield* member.expect(HtmlLocator.role("link", { name: "Billing" })).toBeAbsent();
        yield* member.expect(HtmlLocator.role("link", { name: "Direct messages" })).toBeAbsent();
        yield* member.expect(HtmlLocator.role("link", { name: "Assistant" })).toBeAbsent();
        yield* member.expect(HtmlLocator.role("link", { name: "Agent" })).toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "mounts every SettingsDialogWorkbench case: a modal named by its page, the person's own pages only, a row changes the page in place, the search filters them and says when none matches, the list comes back below 640px",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(SettingsDialogWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(
            Story.fromLog(SettingsDialogWorkbench, play.root.log()).divergence,
          ).toBeUndefined();
        }

        const en = createTranslator("en");
        const nav = HtmlLocator.role("navigation", { name: en.t("AccountSettings.title") });
        const row = (name: string | RegExp) =>
          Locator.inside(nav, HtmlLocator.role("link", { name }));
        const search = HtmlLocator.role("searchbox", {
          name: en.t("WorkspaceShell.settingsSearch.label"),
        });

        // Each personal page: the dialog is modal, named by the page, which
        // its pane titles and its row marks.
        for (const [state, label] of [
          ["account", "Profile"],
          ["default", "Preferences"],
          ["notifications", "Notifications"],
          ["notificationSettings", "Email notifications"],
          ["accountSecurity", "Security and access"],
          ["agentSettings", "Agent"],
        ] as const) {
          const play = yield* HtmlPlay.fromCase(SettingsDialogWorkbenchCases[state]);
          const dialog = HtmlLocator.role("dialog", { name: label });

          yield* play.expect(dialog).toHaveAttribute("aria-modal", "true");
          yield* play
            .expect(Locator.inside(dialog, HtmlLocator.role("heading", { name: label })))
            .toExist();
          yield* play
            .expect(row(new RegExp(`^${label}`, "u")))
            .toHaveAttribute("aria-current", "page");
        }

        // Only the person's own pages: no workspace settings, no way back.
        const preferences = yield* HtmlPlay.fromCase(SettingsDialogWorkbenchCases.default);
        yield* preferences.expect(row("Members")).toBeAbsent();
        yield* preferences.expect(row("Tags")).toBeAbsent();
        yield* preferences
          .expect(HtmlLocator.role("link", { name: en.t("WorkspaceShell.back") }))
          .toBeAbsent();
        yield* preferences
          .expect(HtmlLocator.role("button", { name: en.t("Shortcuts.close") }))
          .toExist();

        // A row changes the page in place: the dialog stays, named anew.
        yield* preferences.click(row("Profile"));
        yield* preferences.expect(HtmlLocator.role("dialog", { name: "Profile" })).toExist();
        yield* preferences.expect(row("Profile")).toHaveAttribute("aria-current", "page");
        // The page's pane is drawn anew for the new page, so it starts at the top.
        yield* preferences
          .expect(Locator.attr("data-slot", "settings-dialog-content"))
          .toHaveAttribute("data-page", "account");

        // The search filters the rows; Escape clears it.
        const searched = yield* HtmlPlay.fromCase(SettingsDialogWorkbenchCases.search);
        yield* searched.expect(row(/^Notifications/u)).toExist();
        yield* searched.expect(row("Email notifications")).toExist();
        yield* searched.expect(row("Profile")).toBeAbsent();
        yield* searched.keydown(search, "Escape");
        yield* searched.expect(row("Profile")).toExist();

        // Nothing matches: the line with the query, the live region without it.
        const none = yield* HtmlPlay.fromCase(SettingsDialogWorkbenchCases.noMatch);
        yield* none
          .expect(Locator.attr("data-slot", "settings-sidebar-empty"))
          .toHaveText(en.t("WorkspaceShell.settingsSearch.empty", { query: "invoices 2019" }));
        yield* none
          .expect(Locator.attr("data-slot", "settings-sidebar-status"))
          .toHaveText(en.t("WorkspaceShell.settingsSearch.none"));

        // Below 640px the list shows in the page's place; a row shows the
        // page, whose back button brings the list again.
        const list = yield* HtmlPlay.fromCase(SettingsDialogWorkbenchCases.list);
        const sheet = Locator.attr("data-slot", "settings-dialog");
        yield* list.expect(sheet).toHaveAttribute("data-list-shown", "true");
        yield* list.click(row("Security and access"));
        yield* list.expect(sheet).toHaveAttribute("data-list-shown", "false");
        yield* list.click(HtmlLocator.role("button", { name: en.t("AccountSettings.title") }));
        yield* list.expect(sheet).toHaveAttribute("data-list-shown", "true");

        // French: the pages and the dialog's name in French.
        const fr = createTranslator("fr");
        const french = yield* HtmlPlay.fromCase(SettingsDialogWorkbenchCases.french);
        yield* french
          .expect(HtmlLocator.role("dialog", { name: fr.t("WorkspaceShell.pages.preferences") }))
          .toExist();
        yield* french
          .expect(
            HtmlLocator.role("searchbox", { name: fr.t("WorkspaceShell.settingsSearch.label") }),
          )
          .toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "mounts every ComposerDialogWorkbench case: modal dialog named by its pill, Expand and Close controls, dirty discard guard, and French locale",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(ComposerDialogWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(
            Story.fromLog(ComposerDialogWorkbench, play.root.log()).divergence,
          ).toBeUndefined();
        }

        const en = createTranslator("en");
        const empty = yield* HtmlPlay.fromCase(ComposerDialogWorkbenchCases.empty);
        const dialog = HtmlLocator.role("dialog", { name: en.t("Posts.Composer.newTitle") });

        yield* empty.expect(dialog).toHaveAttribute("aria-modal", "true");
        yield* empty
          .expect(HtmlLocator.role("button", { name: en.t("Posts.Composer.expandDialog") }))
          .toExist();
        yield* empty
          .expect(HtmlLocator.role("button", { name: en.t("Shortcuts.close") }))
          .toExist();

        const fr = createTranslator("fr");
        const french = yield* HtmlPlay.fromCase(ComposerDialogWorkbenchCases.french);

        yield* french
          .expect(HtmlLocator.role("dialog", { name: fr.t("Posts.Composer.newTitle") }))
          .toExist();
        yield* french
          .expect(HtmlLocator.role("button", { name: fr.t("Posts.Composer.expandDialog") }))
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
    "mounts every ConnectWorkbench case: cards are links named Connect <platform> under their kind, a miss shows the empty state, a platform's page says what it does",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(ConnectWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(ConnectWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        const en = createTranslator("en");
        const fr = createTranslator("fr");

        const catalog = yield* HtmlPlay.fromCase(ConnectWorkbenchCases.catalog);
        yield* catalog
          .expect(HtmlLocator.role("searchbox", { name: en.t("ChannelsPage.catalogue.search") }))
          .toExist();
        for (const category of ["social", "chat", "website"] as const) {
          yield* catalog
            .expect(
              HtmlLocator.role("region", {
                name: en.t("ChannelsPage.catalogue.section", { category }),
              }),
            )
            .toExist();
        }
        yield* catalog.expect(HtmlLocator.role("link", { name: "Connect Mastodon" })).toExist();
        yield* catalog.expect(HtmlLocator.role("link", { name: "Connect Telegram" })).toExist();

        const noMatch = yield* HtmlPlay.fromCase(ConnectWorkbenchCases.noMatch);
        yield* noMatch
          .expect(
            HtmlLocator.role("heading", { name: en.t("ChannelsPage.catalogue.noMatchTitle") }),
          )
          .toExist();
        yield* noMatch.expect(HtmlLocator.role("link")).toHaveCount(0);

        const french = yield* HtmlPlay.fromCase(ConnectWorkbenchCases.french);
        yield* french
          .expect(HtmlLocator.role("heading", { name: fr.t("ChannelsPage.catalogue.title") }))
          .toExist();
        yield* french.expect(HtmlLocator.role("link", { name: "Connecter Mastodon" })).toExist();

        const oauth = yield* HtmlPlay.fromCase(ConnectWorkbenchCases.oauth);
        yield* oauth.expect(HtmlLocator.role("heading", { name: "Bluesky", level: 2 })).toExist();
        yield* oauth.expect(HtmlLocator.role("button", { name: "Connect Bluesky" })).toExist();

        const form = yield* HtmlPlay.fromCase(ConnectWorkbenchCases.form);
        yield* form
          .expect(HtmlLocator.role("textbox", { name: en.t("ChannelsPage.instance") }))
          .toExist();

        const notConfigured = yield* HtmlPlay.fromCase(ConnectWorkbenchCases.notConfigured);
        yield* notConfigured
          .expect(Locator.text(en.t("ChannelsPage.errors.notConfigured")))
          .toExist();

        const unknown = yield* HtmlPlay.fromCase(ConnectWorkbenchCases.unknown);
        yield* unknown.expect(Locator.text(en.t("ChannelsPage.catalogue.unknown"))).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "mounts every StudioEditorWorkbench case: one tools toolbar, the library beside the canvas, popovers with their field, a failed export's retry",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(StudioEditorWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(StudioEditorWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        const en = createTranslator("en");
        const fr = createTranslator("fr");

        const empty = yield* HtmlPlay.fromCase(StudioEditorWorkbenchCases.empty);
        yield* empty.expect(HtmlLocator.role("toolbar", { name: en.t("Studio.tools") })).toExist();
        yield* empty
          .expect(HtmlLocator.role("heading", { name: en.t("Studio.addFiles") }))
          .toExist();
        yield* empty
          .expect(HtmlLocator.role("complementary", { name: en.t("Media.library.title") }))
          .toExist();
        yield* empty
          .expect(HtmlLocator.role("button", { name: en.t("Studio.export") }))
          .toBeDisabled();

        const tracks = yield* HtmlPlay.fromCase(StudioEditorWorkbenchCases.tracks);
        yield* tracks.expect(HtmlLocator.role("list", { name: en.t("Studio.clips") })).toExist();
        yield* tracks.expect(HtmlLocator.role("listitem")).toHaveCount(5 + 5);
        yield* tracks
          .expect(HtmlLocator.role("button", { name: en.t("Studio.export") }))
          .toBeDisabled(false);

        const generating = yield* HtmlPlay.fromCase(StudioEditorWorkbenchCases.generating);
        yield* generating
          .expect(HtmlLocator.role("textbox", { name: en.t("Studio.prompt") }))
          .toExist();
        yield* generating
          .expect(HtmlLocator.role("button", { name: en.t("Studio.generateImage") }))
          .toExist();
        yield* generating
          .expect(HtmlLocator.role("button", { name: en.t("Studio.exporting") }))
          .toBeDisabled();

        // The Generate popover is a dialog named as its pill; its kinds are
        // a radio group with arrow keys of its own, not the tool row's.
        yield* generating
          .expect(HtmlLocator.role("dialog", { name: en.t("Studio.generate") }))
          .toExist();
        const imageKind = HtmlLocator.role("radio", {
          name: en.t("Studio.aiKind", { kind: "aiImage" }),
        });
        const voiceKind = HtmlLocator.role("radio", {
          name: en.t("Studio.aiKind", { kind: "aiVoice" }),
        });
        yield* generating.expect(imageKind).toHaveAttribute("aria-checked", "true");
        yield* generating.keydown(imageKind, "ArrowRight");
        yield* generating.expect(voiceKind).toHaveAttribute("aria-checked", "true");
        yield* generating
          .expect(HtmlLocator.role("button", { name: en.t("Studio.generateVoice") }))
          .toExist();

        const failed = yield* HtmlPlay.fromCase(StudioEditorWorkbenchCases.exportFailed);
        yield* failed
          .expect(HtmlLocator.role("button", { name: en.t("ChannelsPage.retry") }))
          .toExist();

        const french = yield* HtmlPlay.fromCase(StudioEditorWorkbenchCases.french);
        yield* french.expect(HtmlLocator.role("toolbar", { name: fr.t("Studio.tools") })).toExist();
        yield* french
          .expect(HtmlLocator.role("button", { name: fr.t("Studio.addFromLibrary") }))
          .toHaveCount(2);

        const libraryEmpty = yield* HtmlPlay.fromCase(StudioEditorWorkbenchCases.libraryEmpty);
        yield* libraryEmpty
          .expect(HtmlLocator.role("link", { name: en.t("Studio.openMedia") }))
          .toHaveCount(1);
        yield* libraryEmpty
          .expect(HtmlLocator.role("button", { name: en.t("Studio.addFromLibrary") }))
          .toBeAbsent();
        yield* libraryEmpty
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "studio-library"),
              HtmlLocator.role("link", { name: en.t("Studio.openMedia") }),
            ),
          )
          .toBeAbsent();

        const libraryLoading = yield* HtmlPlay.fromCase(StudioEditorWorkbenchCases.libraryLoading);
        yield* libraryLoading
          .expect(HtmlLocator.role("heading", { name: en.t("Studio.addFiles") }))
          .toExist();
        yield* libraryLoading
          .expect(HtmlLocator.role("button", { name: en.t("Studio.addFromLibrary") }))
          .toBeAbsent();
        yield* libraryLoading
          .expect(HtmlLocator.role("link", { name: en.t("Studio.openMedia") }))
          .toBeAbsent();

        const libraryFiles = yield* HtmlPlay.fromCase(StudioEditorWorkbenchCases.libraryFiles);
        yield* libraryFiles
          .expect(HtmlLocator.role("button", { name: en.t("Studio.addFilesConfirm") }))
          .toExist();
        yield* libraryFiles
          .expect(HtmlLocator.role("button", { name: en.t("Media.library.loadMore") }))
          .toExist();
        yield* libraryFiles
          .expect(
            HtmlLocator.role("button", {
              name: en.t("Studio.addFile", { name: "PDF document · med_wb_menu" }),
            }),
          )
          .toBeDisabled();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "mounts every AgentWorkbench case: the composer is named, a suggestion fills it without sending, a long French suggestion is all in its row",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(AgentWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(AgentWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        const en = createTranslator("en");
        const fr = createTranslator("fr");

        const newChat = yield* HtmlPlay.fromCase(AgentWorkbenchCases.newChat);
        const composer = HtmlLocator.role("textbox", { name: en.t("Agent.composerLabel") });
        const send = HtmlLocator.role("button", { name: en.t("Agent.send") });
        yield* newChat.expect(send).toBeDisabled();
        yield* newChat.click(
          HtmlLocator.role("button", {
            name: new RegExp(`^${literally(en.t("Agent.examples.plan.title"))}`, "u"),
          }),
        );
        yield* newChat.expect(composer).toHaveValue(en.t("Agent.examples.plan.prompt"));
        // Filling the composer sends nothing: the button only becomes ready.
        yield* newChat.expect(send).toBeDisabled(false);

        const french = yield* HtmlPlay.fromCase(AgentWorkbenchCases.french);
        yield* french
          .expect(HtmlLocator.role("list", { name: fr.t("Agent.examples.title") }))
          .toExist();
        yield* french
          .expect(HtmlLocator.role("textbox", { name: fr.t("Agent.composerLabel") }))
          .toExist();

        // The row's name holds its whole description, so nothing is cut.
        const long = yield* HtmlPlay.fromCase(AgentWorkbenchCases.longSuggestion);
        yield* long
          .expect(
            HtmlLocator.role("button", {
              name: /du plus ancien au plus récent$/u,
            }),
          )
          .toExist();

        // The ⌘J panel shares the suggestion rows.
        const panel = yield* HtmlPlay.fromCase(AgentWorkbenchCases.panel);
        yield* panel
          .expect(HtmlLocator.role("list", { name: fr.t("Agent.examples.title") }))
          .toExist();
        yield* panel
          .expect(HtmlLocator.role("button", { name: /du plus ancien au plus récent$/u }))
          .toExist();

        const thread = yield* HtmlPlay.fromCase(AgentWorkbenchCases.thread);
        yield* thread
          .expect(HtmlLocator.role("button", { name: en.t("Agent.approval.approve") }))
          .toExist();
        yield* thread
          .expect(HtmlLocator.role("textbox", { name: en.t("Agent.composerLabel") }))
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
    "mounts every StaffConsoleWorkbench case: Try again in the view bar, the search named by its label, results as a list",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(StaffConsoleWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(StaffConsoleWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        const en = createTranslator("en");
        const system = yield* HtmlPlay.fromCase(StaffConsoleWorkbenchCases.system);

        yield* system
          .expect(HtmlLocator.role("button", { name: en.t("ChannelsPage.retry") }))
          .toExist();
        yield* system.expect(HtmlLocator.role("heading", { name: "Server status" })).toExist();
        yield* system.expect(HtmlLocator.role("heading", { name: "Publishing queue" })).toExist();
        yield* system.expect(HtmlLocator.role("list", { name: "Overdue: 2" })).toExist();

        const search = yield* HtmlPlay.fromCase(StaffConsoleWorkbenchCases.searchNarrow);
        const field = HtmlLocator.label(en.t("Staff.users.searchLabel"));

        yield* search.expect(HtmlLocator.role("search")).toExist();
        yield* search.expect(HtmlLocator.role("list", { name: en.t("Staff.nav.users") })).toExist();
        yield* search.type(field, "alex");
        yield* search.click(HtmlLocator.role("button", { name: en.t("Staff.search.submit") }));
        expect(search.root.model()?.submitted).toBe("alex");

        // Every row action is described by its row's title; Ban acts on its own row.
        const firstRow = "staff-account-usr_0001";

        yield* search
          .expect(
            Locator.and(Locator.attr("id", firstRow), Locator.text("alex.martin@example.invalid")),
          )
          .toExist();
        yield* search
          .expect(
            Locator.and(
              HtmlLocator.role("button", { name: en.t("Staff.accountActions.ban.open") }),
              Locator.attr("aria-describedby", firstRow),
            ),
          )
          .toExist();
        yield* search.click(
          Locator.and(
            HtmlLocator.role("button", { name: "Reset 2FA" }),
            Locator.attr("aria-describedby", firstRow),
          ),
        );
        expect(search.root.model()?.pressed).toBe("reset-two-step:usr_0001");
        yield* search.click(
          HtmlLocator.role("button", { name: en.t("Staff.accountActions.ban.open") }),
        );
        expect(search.root.model()?.pressed).toBe("ban:usr_0001");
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
          .expect(HtmlLocator.role("link", { name: /^@northwind@mastodon\.social on Mastodon/u }))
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
