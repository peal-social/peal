import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { t } from "#lib/i18n";
import { WorkspaceSectionSchema } from "#routes";
import { CommandPaletteIsland } from "#shell/CommandPalette";
import { CustomizeSidebarDialog } from "#shell/CustomizeSidebarDialog";
import { HelpDialog } from "#shell/HelpDialog";
import {
  DesktopRail,
  DesktopSidebar,
  MobileBottomDock,
  TabletSidebarDrawer,
} from "#shell/Navigation";
import { PreferencesDialog } from "#shell/PreferencesDialog";
import { WorkspaceSummarySchema } from "#shell/providers";
import { isHomeWorkspaceSection } from "#shell/sections";
import { ShortcutSheet } from "#shell/ShortcutSheet";

const MainContentRef = Html.ref("MainContent", "main");

/**
 * Shared accessible `"Skip to content"` bypass link targeting `#main-content`.
 * Rendered by `AppShell` on standard workspace screens and by `SettingsScreen`
 * directly before `<nav aria-label="Settings">` in dedicated Settings mode.
 */
export const skipToContentLink = <Msg>(h: Html.H<Msg>, onSkip: Msg) =>
  h.a
    .attrs({ href: "#main-content" })
    .class(
      "sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 " +
        "focus:rounded-control focus:bg-brand focus:px-3 focus:py-1.5 focus:text-xs focus:font-medium focus:text-brand-foreground",
    )
    .on("click", onSkip, { preventDefault: true })
    .children(t("app.skipToContent"));

const AppShellProps = Schema.Struct({
  workspace: Schema.String,
  activeSection: Schema.NullOr(WorkspaceSectionSchema),
  unreadInbox: Schema.Boolean,
  workspaces: Schema.optionalKey(Schema.Array(WorkspaceSummarySchema)),
});

const AppShellMessage = UiSchema.TaggedEnum({
  SkippedToMain: {},
});

/**
 * Calm high-density workspace shell wrapping all authenticated workspace routes:
 * - `> 880px`: `48px` primary icon rail + collapsible/hover-peek `244px` Home sidebar + `12px` rounded inset `<main>` canvas
 * - `641px–880px`: `48px` icon rail + edge-to-edge `<main>` + swipeable `330px` sidebar drawer
 * - `<= 640px`: full-width `<main>` + frosted-glass floating bottom dock (`56px`) + circular Compose FAB
 *
 * Notice `AppShell` does NOT read `ShellUiProvider` or `ThemeProvider`: opening
 * `⌘K`, typing in the Command Palette, collapsing/peeking the sidebar, toggling
 * theme, or opening drawers never re-renders `<main>` screen content passed via
 * the `main` slot.
 */
export const AppShell = Html.component({
  name: "AppShell",
  props: AppShellProps,
  model: Schema.Null,
  message: AppShellMessage,
  slots: ["main"],
}).make({
  init: () => null,
  update: {
    SkippedToMain: ($) =>
      $.run(HtmlCommand.Focus.make({ ref: MainContentRef }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const navProps = {
      workspace: h.props.workspace,
      activeSection: h.props.activeSection,
      unreadInbox: h.props.unreadInbox,
      ...(h.props.workspaces === undefined ? {} : { workspaces: h.props.workspaces }),
    };

    const isSettingsMode = h.props.activeSection === "settings";
    const showDesktopSidebar = isHomeWorkspaceSection(h.props.activeSection);

    return h.div.class("flex h-dvh w-full overflow-hidden bg-chrome text-ink-primary").children(
      !isSettingsMode && skipToContentLink(h, AppShellMessage.SkippedToMain()),
      !isSettingsMode && DesktopRail(h, { key: "desktop-rail", props: navProps }),
      showDesktopSidebar && DesktopSidebar(h, { key: "desktop-sidebar", props: navProps }),
      !isSettingsMode && TabletSidebarDrawer(h, { key: "tablet-drawer", props: navProps }),
      // Mount CommandPaletteIsland and ShortcutSheet before `<main>` so shell
      // sequences always take precedence over single-key screen shortcuts.
      CommandPaletteIsland(h, {
        key: "command-palette",
        props: {
          workspace: h.props.workspace,
          activeSection: h.props.activeSection,
          ...(h.props.workspaces === undefined ? {} : { workspaces: h.props.workspaces }),
        },
      }),
      ShortcutSheet(h, { key: "shortcut-sheet" }),
      HelpDialog(h, { key: "help-dialog", props: { workspace: h.props.workspace } }),
      CustomizeSidebarDialog(h, { key: "customize-sidebar-dialog" }),
      PreferencesDialog(h, { key: "preferences-dialog" }),
      isSettingsMode
        ? h.div
            .class("relative flex min-w-0 flex-1 flex-col overflow-hidden bg-chrome")
            .children(h.slots.main)
        : h.main
            .ref(MainContentRef)
            .id("main-content")
            .attrs({ tabindex: "-1" })
            .class(
              "relative flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas outline-none " +
                "sidebar:my-2 sidebar:mr-2 sidebar:rounded-canvas sidebar:border-[0.5px] " +
                "sidebar:border-hairline sidebar:shadow-canvas",
            )
            .children(h.slots.main),
      !isSettingsMode && MobileBottomDock(h, { key: "mobile-dock", props: navProps }),
    );
  },
});
