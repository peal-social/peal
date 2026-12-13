import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command, Component, UiSchema } from "effect/ui";
import { PersistTheme, readDocumentTheme, ThemeModeSchema } from "#lib/theme";

const SIDEBAR_COLLAPSED_STORAGE_KEY = "peal.sidebarCollapsed";

const readSidebarCollapsed = (): boolean => {
  if (typeof globalThis.localStorage === "undefined") {
    return false;
  }
  try {
    return globalThis.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
};

const PersistSidebarCollapsed = Command.make(
  "peal/shell/PersistSidebarCollapsed",
  { args: { collapsed: Schema.Boolean } },
  ({ collapsed }) =>
    Effect.sync(() => {
      if (typeof globalThis.localStorage === "undefined") {
        return;
      }
      try {
        globalThis.localStorage.setItem(
          SIDEBAR_COLLAPSED_STORAGE_KEY,
          collapsed ? "true" : "false",
        );
      } catch {
        // Ignore private-mode / quota rejections.
      }
    }),
);

const DelayPeekHideCommand = Command.make("peal/shell/DelayPeekHide", { mode: "switch" }, () =>
  Effect.sleep("180 millis"),
);

export const WorkspaceSummarySchema = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
});

export const ThemeMessage = UiSchema.TaggedEnum({
  Toggled: {},
  Set: { theme: ThemeModeSchema },
});

/**
 * Hosted root provider owning the active Light/Dark theme.
 * Only leaf components that read `ThemeProvider` re-render on theme toggle.
 */
export const ThemeProvider = Component.define({
  name: "ThemeProvider",
  model: Schema.Struct({ theme: ThemeModeSchema }),
  message: ThemeMessage,
  shares: {
    value: ({ model }) => model.theme,
    receives: ["Toggled", "Set"],
  },
}).make({
  init: () => ({ theme: readDocumentTheme() }),
  update: {
    Toggled: ($) => {
      const next = $.model.theme === "dark" ? "light" : "dark";
      return $.evolve({ theme: next }).run(PersistTheme.make({ theme: next }).pipe(Command.asNoop));
    },
    Set: ($, { theme }) =>
      $.evolve({ theme }).run(PersistTheme.make({ theme }).pipe(Command.asNoop)),
  },
});

export const ShellUiMessage = UiSchema.TaggedEnum({
  SetMobileDrawerOpen: { open: Schema.Boolean },
  ToggleMobileDrawer: {},
  ToggleDesktopSidebar: {},
  SetDesktopSidebarCollapsed: { collapsed: Schema.Boolean },
  PeekSidebarEntered: {},
  PeekSidebarLeft: {},
  PeekSidebarDismissed: {},
  PeekSidebarHideElapsed: {},
  OpenPalette: {},
  ClosePalette: {},
  TogglePalette: {},
  OpenShortcuts: {},
  CloseShortcuts: {},
  ToggleShortcuts: {},
  ToggleSection: { section: Schema.String },
});

const ShellUiModel = Schema.Struct({
  mobileDrawerOpen: Schema.Boolean,
  desktopSidebarCollapsed: Schema.Boolean,
  desktopSidebarPeeking: Schema.Boolean,
  paletteOpen: Schema.Boolean,
  paletteOpenSeq: Schema.Finite,
  shortcutsOpen: Schema.Boolean,
  collapsedSections: Schema.Array(Schema.String),
});

/**
 * Hosted root provider owning ephemeral shell chrome (Command Palette open state
 * & sequence counter, keyboard shortcuts modal, desktop sidebar collapse/peek state,
 * mobile/tablet sidebar drawer, and collapsible sidebar groups). Kept strictly
 * separate from `<main>` route content so opening `⌘K`, collapsing/peeking the
 * sidebar, or toggling navigation drawers causes zero re-renders of active screens.
 */
export const ShellUiProvider = Component.define({
  name: "ShellUiProvider",
  restore: false,
  model: ShellUiModel,
  message: ShellUiMessage,
  shares: {
    value: ({ model }) => model,
    receives: [
      "SetMobileDrawerOpen",
      "ToggleMobileDrawer",
      "ToggleDesktopSidebar",
      "SetDesktopSidebarCollapsed",
      "PeekSidebarEntered",
      "PeekSidebarLeft",
      "PeekSidebarDismissed",
      "OpenPalette",
      "ClosePalette",
      "TogglePalette",
      "OpenShortcuts",
      "CloseShortcuts",
      "ToggleShortcuts",
      "ToggleSection",
    ],
  },
}).make({
  init: () => ({
    mobileDrawerOpen: false,
    desktopSidebarCollapsed: readSidebarCollapsed(),
    desktopSidebarPeeking: false,
    paletteOpen: false,
    paletteOpenSeq: 0,
    shortcutsOpen: false,
    collapsedSections: [],
  }),
  update: {
    SetMobileDrawerOpen: ($, { open }) => {
      const next = $.evolve({
        mobileDrawerOpen: open,
        ...(open ? { paletteOpen: false, shortcutsOpen: false, desktopSidebarPeeking: false } : {}),
      });
      return open ? next.run(Command.interrupt(DelayPeekHideCommand)) : next;
    },
    ToggleMobileDrawer: ($) =>
      $.evolve({
        mobileDrawerOpen: (open) => !open,
        paletteOpen: false,
        shortcutsOpen: false,
        desktopSidebarPeeking: false,
      }).run(Command.interrupt(DelayPeekHideCommand)),
    ToggleDesktopSidebar: ($) => {
      const next = !$.model.desktopSidebarCollapsed;
      return $.evolve({
        desktopSidebarCollapsed: next,
        desktopSidebarPeeking: false,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        PersistSidebarCollapsed.make({ collapsed: next }).pipe(Command.asNoop),
      );
    },
    SetDesktopSidebarCollapsed: ($, { collapsed }) => {
      if ($.model.desktopSidebarCollapsed === collapsed && !$.model.desktopSidebarPeeking) {
        return $.model;
      }
      return $.evolve({
        desktopSidebarCollapsed: collapsed,
        desktopSidebarPeeking: false,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        PersistSidebarCollapsed.make({ collapsed }).pipe(Command.asNoop),
      );
    },
    PeekSidebarEntered: ($) => {
      if (!$.model.desktopSidebarCollapsed) {
        return $.model;
      }
      return $.model.desktopSidebarPeeking
        ? $.run(Command.interrupt(DelayPeekHideCommand))
        : $.evolve({ desktopSidebarPeeking: true }).run(Command.interrupt(DelayPeekHideCommand));
    },
    PeekSidebarLeft: ($) => {
      if (!$.model.desktopSidebarCollapsed || !$.model.desktopSidebarPeeking) {
        return $.model;
      }
      return $.run(
        DelayPeekHideCommand.make().pipe(
          Command.map(() => ShellUiMessage.PeekSidebarHideElapsed()),
        ),
      );
    },
    PeekSidebarDismissed: ($) =>
      $.model.desktopSidebarPeeking
        ? $.evolve({ desktopSidebarPeeking: false }).run(Command.interrupt(DelayPeekHideCommand))
        : $.model,
    PeekSidebarHideElapsed: ($) =>
      $.model.desktopSidebarPeeking ? $.evolve({ desktopSidebarPeeking: false }) : $.model,
    OpenPalette: ($) =>
      $.evolve({
        paletteOpen: true,
        paletteOpenSeq: (seq) => seq + 1,
        mobileDrawerOpen: false,
        shortcutsOpen: false,
        desktopSidebarPeeking: false,
      }).run(Command.interrupt(DelayPeekHideCommand)),
    ClosePalette: ($) => $.evolve({ paletteOpen: false }),
    TogglePalette: ($) =>
      $.model.paletteOpen
        ? $.evolve({ paletteOpen: false })
        : $.evolve({
            paletteOpen: true,
            paletteOpenSeq: (seq) => seq + 1,
            mobileDrawerOpen: false,
            shortcutsOpen: false,
            desktopSidebarPeeking: false,
          }).run(Command.interrupt(DelayPeekHideCommand)),
    OpenShortcuts: ($) =>
      $.evolve({
        shortcutsOpen: true,
        paletteOpen: false,
        mobileDrawerOpen: false,
        desktopSidebarPeeking: false,
      }).run(Command.interrupt(DelayPeekHideCommand)),
    CloseShortcuts: ($) => $.evolve({ shortcutsOpen: false }),
    ToggleShortcuts: ($) =>
      $.model.shortcutsOpen
        ? $.evolve({ shortcutsOpen: false })
        : $.evolve({
            shortcutsOpen: true,
            paletteOpen: false,
            mobileDrawerOpen: false,
            desktopSidebarPeeking: false,
          }).run(Command.interrupt(DelayPeekHideCommand)),
    ToggleSection: ($, { section }) =>
      $.evolve({
        collapsedSections: (current) =>
          current.includes(section)
            ? current.filter((item) => item !== section)
            : [...current, section],
      }),
  },
});

export const ComposeUiMessage = UiSchema.TaggedEnum({
  RequestCompose: {},
  Consumed: {},
});

/**
 * Dedicated zero-blast-radius compose trigger provider separating `"New post"`
 * requests (sidebar, mobile FAB, Command Palette) from `ShellUiProvider` so
 * opening `⌘K`, toggling theme, or opening drawers never re-renders `PostsScreen`.
 */
export const ComposeUiProvider = Component.define({
  name: "ComposeUiProvider",
  restore: false,
  model: Schema.Struct({ pendingOpen: Schema.Boolean }),
  message: ComposeUiMessage,
  shares: {
    value: ({ model }) => model.pendingOpen,
    receives: ["RequestCompose", "Consumed"],
  },
}).make({
  init: () => ({ pendingOpen: false }),
  update: {
    RequestCompose: ($) => $.evolve({ pendingOpen: true }),
    Consumed: ($) => $.evolve({ pendingOpen: false }),
  },
});
