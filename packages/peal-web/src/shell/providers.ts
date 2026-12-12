import * as Schema from "effect/Schema";
import { Command, Component, UiSchema } from "effect/ui";
import { PersistTheme, readDocumentTheme, ThemeModeSchema } from "#lib/theme";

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
  OpenPalette: {},
  ClosePalette: {},
  TogglePalette: {},
  ToggleSection: { section: Schema.String },
});

const ShellUiModel = Schema.Struct({
  mobileDrawerOpen: Schema.Boolean,
  paletteOpen: Schema.Boolean,
  paletteOpenSeq: Schema.Finite,
  collapsedSections: Schema.Array(Schema.String),
});

/**
 * Hosted root provider owning ephemeral shell chrome (Command Palette open state
 * & sequence counter, mobile/tablet sidebar drawer, and collapsible sidebar groups).
 * Kept strictly separate from `<main>` route content so opening `⌘K` or toggling
 * navigation drawers causes zero re-renders of active screens.
 */
export const ShellUiProvider = Component.define({
  name: "ShellUiProvider",
  model: ShellUiModel,
  message: ShellUiMessage,
  shares: {
    value: ({ model }) => model,
    receives: [
      "SetMobileDrawerOpen",
      "ToggleMobileDrawer",
      "OpenPalette",
      "ClosePalette",
      "TogglePalette",
      "ToggleSection",
    ],
  },
}).make({
  init: () => ({
    mobileDrawerOpen: false,
    paletteOpen: false,
    paletteOpenSeq: 0,
    collapsedSections: [],
  }),
  update: {
    SetMobileDrawerOpen: ($, { open }) => $.evolve({ mobileDrawerOpen: open }),
    ToggleMobileDrawer: ($) => $.evolve({ mobileDrawerOpen: (open) => !open }),
    OpenPalette: ($) =>
      $.evolve({
        paletteOpen: true,
        paletteOpenSeq: (seq) => seq + 1,
        mobileDrawerOpen: false,
      }),
    ClosePalette: ($) => $.evolve({ paletteOpen: false }),
    TogglePalette: ($) =>
      $.model.paletteOpen
        ? $.evolve({ paletteOpen: false })
        : $.evolve({
            paletteOpen: true,
            paletteOpenSeq: (seq) => seq + 1,
            mobileDrawerOpen: false,
          }),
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
