import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command, Component, UiSchema } from "effect/ui";
import { PersistTheme, readDocumentTheme, ThemeModeSchema } from "#lib/theme";
import { WorkspaceSectionSchema } from "#routes";
import {
  DEFAULT_SIDEBAR_CONFIG,
  normalizeSidebarConfig,
  RawSidebarConfigSchema,
  SidebarConfigSchema,
  type SidebarConfig,
} from "#shell/sections";

const SIDEBAR_COLLAPSED_STORAGE_KEY = "peal.sidebarCollapsed";
const SIDEBAR_CONFIG_STORAGE_KEY = "peal.sidebarConfig";
const RAIL_EXPANDED_STORAGE_KEY = "peal.railExpanded";

const SidebarConfigJson = Schema.fromJsonString(SidebarConfigSchema);
const RawSidebarConfigJson = Schema.fromJsonString(RawSidebarConfigSchema);

const readSidebarConfig = (): SidebarConfig => {
  if (typeof globalThis.localStorage === "undefined") {
    return DEFAULT_SIDEBAR_CONFIG;
  }
  try {
    const raw = globalThis.localStorage.getItem(SIDEBAR_CONFIG_STORAGE_KEY);
    if (raw === null) {
      return DEFAULT_SIDEBAR_CONFIG;
    }
    return Schema.decodeOption(RawSidebarConfigJson)(raw).pipe(
      Option.map(normalizeSidebarConfig),
      Option.getOrElse(() => DEFAULT_SIDEBAR_CONFIG),
    );
  } catch {
    return DEFAULT_SIDEBAR_CONFIG;
  }
};

const PersistSidebarConfig = Command.make(
  "peal/shell/PersistSidebarConfig",
  { args: { config: SidebarConfigSchema } },
  ({ config }) =>
    Schema.encodeEffect(SidebarConfigJson)(config).pipe(
      Effect.andThen((encoded) =>
        Effect.sync(() => {
          if (typeof globalThis.localStorage === "undefined") {
            return;
          }
          try {
            globalThis.localStorage.setItem(SIDEBAR_CONFIG_STORAGE_KEY, encoded);
          } catch {
            // Ignore private-mode / quota rejections.
          }
        }),
      ),
      Effect.ignore,
    ),
);

const readBooleanStorage = (key: string): boolean => {
  if (typeof globalThis.localStorage === "undefined") {
    return false;
  }
  try {
    return globalThis.localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
};

const writeBooleanStorage = (key: string, value: boolean): void => {
  if (typeof globalThis.localStorage === "undefined") {
    return;
  }
  try {
    globalThis.localStorage.setItem(key, value ? "true" : "false");
  } catch {
    // Ignore private-mode / quota rejections.
  }
};

const PersistSidebarCollapsed = Command.make(
  "peal/shell/PersistSidebarCollapsed",
  { args: { collapsed: Schema.Boolean } },
  ({ collapsed }) =>
    Effect.sync(() => writeBooleanStorage(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed)),
);

const PersistRailExpanded = Command.make(
  "peal/shell/PersistRailExpanded",
  { args: { expanded: Schema.Boolean } },
  ({ expanded }) => Effect.sync(() => writeBooleanStorage(RAIL_EXPANDED_STORAGE_KEY, expanded)),
);

const DelayPeekHideCommand = Command.make("peal/shell/DelayPeekHide", { mode: "switch" }, () =>
  Effect.sleep("180 millis"),
);

const DelayPeekSuppressionReleaseCommand = Command.make(
  "peal/shell/DelayPeekSuppressionRelease",
  { mode: "switch" },
  () => Effect.sleep("1200 millis"),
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

export const PreferencesTabSchema = Schema.Literals(["appearance", "notifications", "interface"]);

export type PreferencesTab = typeof PreferencesTabSchema.Type;

export const ShellUiMessage = UiSchema.TaggedEnum({
  SetMobileDrawerOpen: { open: Schema.Boolean },
  ToggleMobileDrawer: {},
  ToggleDesktopSidebar: {},
  SetDesktopSidebarCollapsed: { collapsed: Schema.Boolean },
  CollapseDesktopSidebarByDrag: {},
  SetRailExpanded: { expanded: Schema.Boolean },
  ReleasePeekSuppression: {},
  PeekSidebarEntered: {},
  PeekSidebarLeft: {},
  PeekSidebarDismissed: {},
  PeekSidebarHideElapsed: {},
  OpenPalette: {},
  ClosePalette: {},
  TogglePalette: {},
  OpenHelpMenu: {},
  CloseHelpMenu: {},
  ToggleHelpMenu: {},
  OpenShortcuts: {},
  CloseShortcuts: {},
  ToggleShortcuts: {},
  OpenCustomizeSidebar: {},
  CloseCustomizeSidebar: {},
  OpenPreferences: { tab: Schema.optionalKey(PreferencesTabSchema) },
  SetPreferencesTab: { tab: PreferencesTabSchema },
  ClosePreferences: {},
  UpdateSidebarConfig: { config: SidebarConfigSchema },
  ResetSidebarConfig: {},
  ToggleSection: { section: Schema.String },
});

const ShellUiModel = Schema.Struct({
  mobileDrawerOpen: Schema.Boolean,
  desktopSidebarCollapsed: Schema.Boolean,
  desktopSidebarPeeking: Schema.Boolean,
  peekSuppressed: Schema.Boolean,
  railExpanded: Schema.Boolean,
  paletteOpen: Schema.Boolean,
  paletteOpenSeq: Schema.Finite,
  helpMenuOpen: Schema.Boolean,
  shortcutsOpen: Schema.Boolean,
  customizeSidebarOpen: Schema.Boolean,
  preferencesOpen: Schema.Boolean,
  preferencesTab: PreferencesTabSchema,
  sidebarConfig: SidebarConfigSchema,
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
      "CollapseDesktopSidebarByDrag",
      "SetRailExpanded",
      "ReleasePeekSuppression",
      "PeekSidebarEntered",
      "PeekSidebarLeft",
      "PeekSidebarDismissed",
      "OpenPalette",
      "ClosePalette",
      "TogglePalette",
      "OpenHelpMenu",
      "CloseHelpMenu",
      "ToggleHelpMenu",
      "OpenShortcuts",
      "CloseShortcuts",
      "ToggleShortcuts",
      "OpenCustomizeSidebar",
      "CloseCustomizeSidebar",
      "OpenPreferences",
      "SetPreferencesTab",
      "ClosePreferences",
      "UpdateSidebarConfig",
      "ResetSidebarConfig",
      "ToggleSection",
    ],
  },
}).make({
  init: () => ({
    mobileDrawerOpen: false,
    desktopSidebarCollapsed: readBooleanStorage(SIDEBAR_COLLAPSED_STORAGE_KEY),
    desktopSidebarPeeking: false,
    peekSuppressed: false,
    railExpanded: readBooleanStorage(RAIL_EXPANDED_STORAGE_KEY),
    paletteOpen: false,
    paletteOpenSeq: 0,
    helpMenuOpen: false,
    shortcutsOpen: false,
    customizeSidebarOpen: false,
    preferencesOpen: false,
    preferencesTab: "appearance",
    sidebarConfig: readSidebarConfig(),
    collapsedSections: [],
  }),
  update: {
    SetMobileDrawerOpen: ($, { open }) => {
      if (!open && !$.model.mobileDrawerOpen) {
        return $.model;
      }
      const next = $.evolve({
        mobileDrawerOpen: open,
        ...(open
          ? {
              paletteOpen: false,
              helpMenuOpen: false,
              shortcutsOpen: false,
              customizeSidebarOpen: false,
              preferencesOpen: false,
              desktopSidebarPeeking: false,
              peekSuppressed: false,
            }
          : {}),
      });
      return open
        ? next.run(
            Command.interrupt(DelayPeekHideCommand),
            Command.interrupt(DelayPeekSuppressionReleaseCommand),
          )
        : next;
    },

    ToggleMobileDrawer: ($) =>
      $.evolve({
        mobileDrawerOpen: (open) => !open,
        paletteOpen: false,
        helpMenuOpen: false,
        shortcutsOpen: false,
        customizeSidebarOpen: false,
        preferencesOpen: false,
        desktopSidebarPeeking: false,
        peekSuppressed: false,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        Command.interrupt(DelayPeekSuppressionReleaseCommand),
      ),

    ToggleDesktopSidebar: ($) => {
      const next = !$.model.desktopSidebarCollapsed;
      return $.evolve({
        desktopSidebarCollapsed: next,
        desktopSidebarPeeking: false,
        peekSuppressed: false,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        Command.interrupt(DelayPeekSuppressionReleaseCommand),
        PersistSidebarCollapsed.make({ collapsed: next }).pipe(Command.asNoop),
      );
    },

    SetDesktopSidebarCollapsed: ($, { collapsed }) => {
      if (
        $.model.desktopSidebarCollapsed === collapsed &&
        !$.model.desktopSidebarPeeking &&
        !$.model.peekSuppressed
      ) {
        return $.model;
      }
      return $.evolve({
        desktopSidebarCollapsed: collapsed,
        desktopSidebarPeeking: false,
        peekSuppressed: false,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        Command.interrupt(DelayPeekSuppressionReleaseCommand),
        PersistSidebarCollapsed.make({ collapsed }).pipe(Command.asNoop),
      );
    },

    CollapseDesktopSidebarByDrag: ($) =>
      $.evolve({
        desktopSidebarCollapsed: true,
        desktopSidebarPeeking: false,
        peekSuppressed: true,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        DelayPeekSuppressionReleaseCommand.make().pipe(
          Command.map(() => ShellUiMessage.ReleasePeekSuppression()),
        ),
        PersistSidebarCollapsed.make({ collapsed: true }).pipe(Command.asNoop),
      ),

    SetRailExpanded: ($, { expanded }) => {
      if (
        $.model.railExpanded === expanded &&
        !$.model.desktopSidebarPeeking &&
        !$.model.peekSuppressed
      ) {
        return $.model;
      }
      return $.evolve({
        railExpanded: expanded,
        desktopSidebarPeeking: false,
        peekSuppressed: false,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        Command.interrupt(DelayPeekSuppressionReleaseCommand),
        PersistRailExpanded.make({ expanded }).pipe(Command.asNoop),
      );
    },

    ReleasePeekSuppression: ($) =>
      $.model.peekSuppressed
        ? $.evolve({ peekSuppressed: false }).run(
            Command.interrupt(DelayPeekSuppressionReleaseCommand),
          )
        : $.model,

    PeekSidebarEntered: ($) => {
      if (!$.model.desktopSidebarCollapsed || $.model.peekSuppressed) {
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
      $.model.desktopSidebarPeeking || $.model.peekSuppressed
        ? $.evolve({ desktopSidebarPeeking: false, peekSuppressed: false }).run(
            Command.interrupt(DelayPeekHideCommand),
            Command.interrupt(DelayPeekSuppressionReleaseCommand),
          )
        : $.model,

    PeekSidebarHideElapsed: ($) =>
      $.model.desktopSidebarPeeking ? $.evolve({ desktopSidebarPeeking: false }) : $.model,

    OpenPalette: ($) =>
      $.evolve({
        paletteOpen: true,
        paletteOpenSeq: (seq) => seq + 1,
        mobileDrawerOpen: false,
        helpMenuOpen: false,
        shortcutsOpen: false,
        customizeSidebarOpen: false,
        preferencesOpen: false,
        desktopSidebarPeeking: false,
        peekSuppressed: false,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        Command.interrupt(DelayPeekSuppressionReleaseCommand),
      ),

    ClosePalette: ($) => $.evolve({ paletteOpen: false }),

    TogglePalette: ($) =>
      $.model.paletteOpen
        ? $.evolve({ paletteOpen: false })
        : $.evolve({
            paletteOpen: true,
            paletteOpenSeq: (seq) => seq + 1,
            mobileDrawerOpen: false,
            helpMenuOpen: false,
            shortcutsOpen: false,
            customizeSidebarOpen: false,
            preferencesOpen: false,
            desktopSidebarPeeking: false,
            peekSuppressed: false,
          }).run(
            Command.interrupt(DelayPeekHideCommand),
            Command.interrupt(DelayPeekSuppressionReleaseCommand),
          ),

    OpenHelpMenu: ($) =>
      $.evolve({
        helpMenuOpen: true,
        paletteOpen: false,
        mobileDrawerOpen: false,
        shortcutsOpen: false,
        customizeSidebarOpen: false,
        preferencesOpen: false,
        desktopSidebarPeeking: false,
        peekSuppressed: false,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        Command.interrupt(DelayPeekSuppressionReleaseCommand),
      ),

    CloseHelpMenu: ($) => $.evolve({ helpMenuOpen: false }),

    ToggleHelpMenu: ($) =>
      $.model.helpMenuOpen
        ? $.evolve({ helpMenuOpen: false })
        : $.evolve({
            helpMenuOpen: true,
            paletteOpen: false,
            mobileDrawerOpen: false,
            shortcutsOpen: false,
            customizeSidebarOpen: false,
            preferencesOpen: false,
            desktopSidebarPeeking: false,
            peekSuppressed: false,
          }).run(
            Command.interrupt(DelayPeekHideCommand),
            Command.interrupt(DelayPeekSuppressionReleaseCommand),
          ),

    OpenShortcuts: ($) =>
      $.evolve({
        shortcutsOpen: true,
        paletteOpen: false,
        helpMenuOpen: false,
        mobileDrawerOpen: false,
        customizeSidebarOpen: false,
        preferencesOpen: false,
        desktopSidebarPeeking: false,
        peekSuppressed: false,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        Command.interrupt(DelayPeekSuppressionReleaseCommand),
      ),

    CloseShortcuts: ($) => $.evolve({ shortcutsOpen: false }),

    ToggleShortcuts: ($) =>
      $.model.shortcutsOpen
        ? $.evolve({ shortcutsOpen: false })
        : $.evolve({
            shortcutsOpen: true,
            paletteOpen: false,
            helpMenuOpen: false,
            mobileDrawerOpen: false,
            customizeSidebarOpen: false,
            preferencesOpen: false,
            desktopSidebarPeeking: false,
            peekSuppressed: false,
          }).run(
            Command.interrupt(DelayPeekHideCommand),
            Command.interrupt(DelayPeekSuppressionReleaseCommand),
          ),

    OpenCustomizeSidebar: ($) =>
      $.evolve({
        customizeSidebarOpen: true,
        paletteOpen: false,
        helpMenuOpen: false,
        shortcutsOpen: false,
        preferencesOpen: false,
        mobileDrawerOpen: false,
        desktopSidebarPeeking: false,
        peekSuppressed: false,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        Command.interrupt(DelayPeekSuppressionReleaseCommand),
      ),

    CloseCustomizeSidebar: ($) => $.evolve({ customizeSidebarOpen: false }),

    OpenPreferences: ($, { tab }) =>
      $.evolve({
        preferencesOpen: true,
        preferencesTab: tab ?? $.model.preferencesTab,
        paletteOpen: false,
        helpMenuOpen: false,
        shortcutsOpen: false,
        customizeSidebarOpen: false,
        mobileDrawerOpen: false,
        desktopSidebarPeeking: false,
        peekSuppressed: false,
      }).run(
        Command.interrupt(DelayPeekHideCommand),
        Command.interrupt(DelayPeekSuppressionReleaseCommand),
      ),

    SetPreferencesTab: ($, { tab }) =>
      $.model.preferencesTab === tab ? $.model : $.evolve({ preferencesTab: tab }),

    ClosePreferences: ($) => $.evolve({ preferencesOpen: false }),

    UpdateSidebarConfig: ($, { config }) => {
      const normalized = normalizeSidebarConfig(config);
      return $.evolve({ sidebarConfig: normalized }).run(
        PersistSidebarConfig.make({ config: normalized }).pipe(Command.asNoop),
      );
    },

    ResetSidebarConfig: ($) =>
      $.evolve({ sidebarConfig: DEFAULT_SIDEBAR_CONFIG }).run(
        PersistSidebarConfig.make({ config: DEFAULT_SIDEBAR_CONFIG }).pipe(Command.asNoop),
      ),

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

export const SelectionActionSpecSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  destructive: Schema.optionalKey(Schema.Boolean),
  shortcut: Schema.optionalKey(Schema.Array(Schema.String)),
});

export type SelectionActionSpec = typeof SelectionActionSpecSchema.Type;

export const SelectionContextSchema = Schema.Struct({
  section: WorkspaceSectionSchema,
  groupLabel: Schema.String,
  count: Schema.Finite,
  actions: Schema.Array(SelectionActionSpecSchema),
});

export type SelectionContext = typeof SelectionContextSchema.Type;

export const SelectionActionsMessage = UiSchema.TaggedEnum({
  SetContext: { context: Schema.NullOr(SelectionContextSchema) },
  TriggerAction: { actionId: Schema.String },
  ConsumeAction: {},
});

/**
 * Dedicated zero-blast-radius provider linking active collection selections
 * (`SelectionBar` `⌘ Actions` & `⌘K` Command Palette) to the active screen's
 * bulk mutations without ever re-rendering unrelated shell chrome or screens.
 */
export const SelectionActionsProvider = Component.define({
  name: "SelectionActionsProvider",
  restore: false,
  model: Schema.Struct({
    context: Schema.NullOr(SelectionContextSchema),
    pendingAction: Schema.NullOr(
      Schema.Struct({
        seq: Schema.Finite,
        actionId: Schema.String,
      }),
    ),
    seq: Schema.Finite,
  }),
  message: SelectionActionsMessage,
  shares: {
    value: ({ model }) => ({
      context: model.context,
      pendingAction: model.pendingAction,
    }),
    receives: ["SetContext", "TriggerAction", "ConsumeAction"],
  },
}).make({
  init: () => ({ context: null, pendingAction: null, seq: 0 }),
  update: {
    SetContext: ($, { context }) => $.evolve({ context }),

    TriggerAction: ($, { actionId }) => {
      const nextSeq = $.model.seq + 1;
      return $.evolve({
        seq: nextSeq,
        pendingAction: { seq: nextSeq, actionId },
      });
    },

    ConsumeAction: ($) =>
      $.model.pendingAction === null ? $.model : $.evolve({ pendingAction: null }),
  },
});
