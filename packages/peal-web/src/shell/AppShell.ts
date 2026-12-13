import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { t } from "#lib/i18n";
import { WorkspaceSectionSchema } from "#routes";
import { CommandPaletteIsland } from "#shell/CommandPalette";
import {
  DesktopRail,
  DesktopSidebar,
  MobileBottomDock,
  TabletSidebarDrawer,
} from "#shell/Navigation";
import { WorkspaceSummarySchema } from "#shell/providers";
import { ShortcutSheet } from "#shell/ShortcutSheet";
import { ResizeHandle } from "#ui/resize-handle";

const MainContentRef = Html.ref("MainContent", "main");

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
 * - `> 880px`: `48px` primary icon rail + `244px` contextual sidebar + `12px` rounded inset `<main>` canvas
 * - `641px–880px`: `48px` icon rail + edge-to-edge `<main>` + swipeable `330px` sidebar drawer
 * - `<= 640px`: full-width `<main>` + frosted-glass floating bottom dock (`56px`) + circular Compose FAB
 *
 * Notice `AppShell` does NOT read `ShellUiProvider` or `ThemeProvider`: opening
 * `⌘K`, typing in the Command Palette, toggling theme, or opening drawers never
 * re-renders `<main>` screen content passed via the `main` slot.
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

    const showDesktopSidebar =
      h.props.activeSection !== "inbox" && h.props.activeSection !== "agent";

    return h.div.class("flex h-dvh w-full overflow-hidden bg-chrome text-ink-primary").children(
      h.a
        .attrs({ href: "#main-content" })
        .class(
          "sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 " +
            "focus:rounded-control focus:bg-brand focus:px-3 focus:py-1.5 focus:text-xs focus:font-medium focus:text-brand-foreground",
        )
        .on("click", AppShellMessage.SkippedToMain(), { preventDefault: true })
        .children(t("app.skipToContent")),
      DesktopRail(h, { key: "desktop-rail", props: navProps }),
      showDesktopSidebar
        ? DesktopSidebar(h, { key: "desktop-sidebar", props: navProps })
        : undefined,
      showDesktopSidebar
        ? ResizeHandle(h, {
            cssVar: "--peal-sidebar-width",
            storageKey: "peal.sidebarWidth",
            minWidth: 180,
            maxWidth: 420,
            defaultWidth: 244,
            growDirection: "right",
            label: t("nav.resizeSidebar"),
            class: "hidden sidebar:flex -mx-[3px]",
          })
        : undefined,
      TabletSidebarDrawer(h, { key: "tablet-drawer", props: navProps }),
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
      h.main
        .ref(MainContentRef)
        .id("main-content")
        .attrs({ tabindex: "-1" })
        .class(
          "relative flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas outline-none " +
            "sidebar:my-2 sidebar:mr-2 sidebar:rounded-canvas sidebar:border-[0.5px] " +
            "sidebar:border-hairline sidebar:shadow-canvas",
        )
        .children(h.slots.main),
      MobileBottomDock(h, { key: "mobile-dock", props: navProps }),
    );
  },
});
