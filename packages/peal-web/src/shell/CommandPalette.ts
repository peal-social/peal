import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Combobox, Dialog } from "effect/ui/kit";
import fuzzysort from "fuzzysort";
import { LogOut, Moon, Search, Sun } from "lucide";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { AppRoute, sectionRoute, WorkspaceSectionSchema, type WorkspaceSection } from "#routes";
import { ShellUiMessage, ShellUiProvider, ThemeMessage, ThemeProvider } from "#shell/providers";
import { workspaceSections } from "#shell/sections";
import { DialogBackdrop, DialogPopup, DialogTitle, DialogViewport } from "#ui/dialog";
import { Kbd } from "#ui/kbd";

interface PaletteAction {
  readonly id: string;
  readonly label: string;
  readonly keywords: string;
  readonly group: string;
  readonly shortcut?: readonly string[] | undefined;
  readonly iconNode: typeof Search;
  readonly kind:
    | { readonly _tag: "Navigate"; readonly section: WorkspaceSection }
    | { readonly _tag: "ToggleTheme" }
    | { readonly _tag: "SignOut" };
}

interface PreparedEntry {
  readonly action: PaletteAction;
  readonly labelTarget: ReturnType<typeof fuzzysort.prepare>;
  readonly keywordsTarget: ReturnType<typeof fuzzysort.prepare>;
}

// GC-safe memoization of prepared fuzzysort targets keyed by action list identity.
const preparedCache = new WeakMap<ReadonlyArray<PaletteAction>, ReadonlyArray<PreparedEntry>>();

const prepareActions = (actions: ReadonlyArray<PaletteAction>): ReadonlyArray<PreparedEntry> => {
  const cached = preparedCache.get(actions);
  if (cached !== undefined) {
    return cached;
  }
  const entries = actions.map((action) => ({
    action,
    labelTarget: fuzzysort.prepare(action.label),
    keywordsTarget: fuzzysort.prepare(action.keywords),
  }));
  preparedCache.set(actions, entries);
  return entries;
};

const buildActions = (isDark: boolean, isSignedIn: boolean): ReadonlyArray<PaletteAction> => [
  ...workspaceSections.map((spec): PaletteAction => ({
    id: `nav:${spec.section}`,
    label: t("palette.goTo", { section: t(spec.labelKey) }),
    keywords: spec.keywords,
    group: t("palette.group.navigation"),
    shortcut: ["G", spec.shortcutKey.toUpperCase()],
    iconNode: spec.iconNode,
    kind: { _tag: "Navigate", section: spec.section },
  })),
  {
    id: "action:theme",
    label: isDark ? t("theme.switchToLight") : t("theme.switchToDark"),
    keywords: "theme appearance dark light mode color",
    group: t("palette.group.actions"),
    iconNode: isDark ? Sun : Moon,
    kind: { _tag: "ToggleTheme" },
  },
  ...(isSignedIn
    ? [
        {
          id: "action:sign-out",
          label: t("auth.signOut"),
          keywords: "sign out logout leave account session",
          group: t("palette.group.actions"),
          iconNode: LogOut,
          kind: { _tag: "SignOut" as const },
        },
      ]
    : []),
];

// Stable per-(theme, signedIn) catalogs so WeakMap prepared targets stay hot.
const catalogs = {
  darkSignedOut: buildActions(true, false),
  darkSignedIn: buildActions(true, true),
  lightSignedOut: buildActions(false, false),
  lightSignedIn: buildActions(false, true),
};

const catalogFor = (isDark: boolean, isSignedIn: boolean): ReadonlyArray<PaletteAction> =>
  isDark
    ? isSignedIn
      ? catalogs.darkSignedIn
      : catalogs.darkSignedOut
    : isSignedIn
      ? catalogs.lightSignedIn
      : catalogs.lightSignedOut;

const rankActions = (
  actions: ReadonlyArray<PaletteAction>,
  query: string,
): ReadonlyArray<PaletteAction> => {
  const trimmed = query.trim();
  if (trimmed === "") {
    return actions;
  }
  const results = fuzzysort.go(trimmed, prepareActions(actions), {
    keys: ["labelTarget", "keywordsTarget"],
    threshold: 0.15,
    limit: 24,
  });
  return results.map((result) => result.obj.action);
};

const PaletteBodyProps = Schema.Struct({
  workspace: Schema.String,
  isDark: Schema.Boolean,
  isSignedIn: Schema.Boolean,
});

const PaletteBodyEvents = UiSchema.TaggedEnum({
  Closed: {},
  RequestedNavigate: { section: WorkspaceSectionSchema },
  RequestedToggleTheme: {},
  RequestedSignOut: {},
});

const PaletteBodyMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { query: Schema.String },
  PickedAction: { id: Schema.String },
  Closed: {},
});

const PaletteBody = Html.component({
  name: "CommandPaletteBody",
  props: PaletteBodyProps,
  model: Schema.Struct({ query: Schema.String }),
  message: PaletteBodyMessage,
  events: PaletteBodyEvents,
}).make({
  init: () => ({ query: "" }),
  update: {
    UpdatedQuery: ($, { query }) => $.evolve({ query }),
    Closed: ($) => $.emit(PaletteBodyEvents.Closed()),
    PickedAction: ($, { id }) => {
      const actions = catalogFor($.props.isDark, $.props.isSignedIn);
      const found = actions.find((item) => item.id === id);
      if (found === undefined) {
        return $.emit(PaletteBodyEvents.Closed());
      }
      if (found.kind._tag === "ToggleTheme") {
        return $.emit(PaletteBodyEvents.RequestedToggleTheme());
      }
      if (found.kind._tag === "SignOut") {
        return $.emit(PaletteBodyEvents.RequestedSignOut());
      }
      return $.emit(PaletteBodyEvents.RequestedNavigate({ section: found.kind.section }));
    },
  },
  view: (h, model) => {
    const actions = catalogFor(h.props.isDark, h.props.isSignedIn);
    const isSearching = model.query.trim() !== "";
    const ranked = rankActions(actions, model.query);
    const byId = new Map(ranked.map((item) => [item.id, item]));

    // Omit `group` while fuzzy searching so ranked flat results carry no
    // dangling `aria-labelledby` IDREFs to hidden group headers.
    const comboboxItems = ranked.map((item) => ({
      value: item.id,
      label: item.label,
      ...(isSearching ? {} : { group: item.group }),
    }));

    return Combobox(h, {
      key: "command-palette-combobox",
      props: {
        open: true,
        inline: true,
        filter: "none",
        inputValue: model.query,
        items: comboboxItems,
        autoHighlight: true,
        highlightItemOnHover: true,
        loopFocus: true,
      },
      onEmit: (event) => {
        switch (event._tag) {
          case "RequestedInputValue":
            // Keep the current query stable during the 150ms exit transition
            // instead of flashing the picked action's label into the input.
            return event.reason === "item-press"
              ? undefined
              : PaletteBodyMessage.UpdatedQuery({
                  query: event.inputValue,
                });
          case "Picked":
            return typeof event.value === "string"
              ? PaletteBodyMessage.PickedAction({ id: event.value })
              : undefined;
          case "RequestedClose":
            return PaletteBodyMessage.Closed();
          default:
            return undefined;
        }
      },
      view: (cb) => {
        const renderItem = (value: string) => {
          const action = byId.get(value);
          if (action === undefined) {
            return undefined;
          }
          return cb
            .item({
              value,
              element: h.div.class(
                "mx-1.5 flex h-10 cursor-default items-center gap-2.5 rounded-control px-2.5 " +
                  "text-[13px] text-ink-secondary outline-none select-none " +
                  "data-[highlighted]:bg-surface-overlay-control data-[highlighted]:text-ink-primary",
              ),
            })
            .children(
              icon(h, action.iconNode, {
                class: "size-3.5 text-ink-tertiary",
              }),
              h.span.class("min-w-0 flex-1 truncate").children(action.label),
              action.shortcut === undefined
                ? undefined
                : h.span
                    .class("flex shrink-0 items-center gap-1 text-[11px] text-ink-tertiary")
                    .children(
                      ...action.shortcut.flatMap((key, index) =>
                        index === 0
                          ? [Kbd(h).children(key)]
                          : [
                              h.span.class("text-[10px]").children(t("palette.then")),
                              Kbd(h).children(key),
                            ],
                      ),
                    ),
            );
        };

        return h.div.class("flex min-h-0 flex-1 flex-col").children(
          h.div.class("flex items-center border-b-[0.5px] border-hairline px-3").children(
            icon(h, Search, { class: "mr-2 size-3.5 text-ink-tertiary" }),
            cb.input(
              h.input
                .attrs({
                  "aria-label": t("palette.label"),
                  placeholder: t("palette.placeholder"),
                  autofocus: "",
                })
                .class(
                  "h-10 w-full min-w-0 border-0 bg-transparent text-[13px] text-ink-primary " +
                    "placeholder:text-ink-tertiary focus:outline-none",
                ),
            ),
            Kbd(h, { class: "ml-2 shrink-0" }).children("Esc"),
          ),
          cb
            .list(
              h.div
                .attr("aria-label", t("palette.label"))
                .class("flex-1 overflow-y-auto py-1.5 outline-none"),
            )
            .children(
              ...cb.groups.flatMap((group) => {
                if (group.key === undefined) {
                  return group.items.map((item) => renderItem(item.value));
                }
                return [
                  cb
                    .group({
                      group: group.key,
                      element: h.div.class("mb-1"),
                    })
                    .children(
                      cb
                        .groupLabel({
                          group: group.key,
                          element: h.div.class(
                            "px-4 pt-2 pb-1 text-[11px] font-medium text-ink-tertiary select-none",
                          ),
                        })
                        .children(group.key),
                      ...group.items.map((item) => renderItem(item.value)),
                    ),
                ];
              }),
            ),
          // Keep the `aria-live="polite"` status node rendered without toggling
          // `display: none` so screen readers reliably announce empty results.
          cb
            .empty(
              h.div.class(
                cn("text-center text-xs text-ink-tertiary", cb.listEmpty ? "px-4 py-8" : "sr-only"),
              ),
            )
            .children(cb.listEmpty ? t("palette.empty") : undefined),
        );
      },
    });
  },
});

const IslandProps = Schema.Struct({
  workspace: Schema.String,
});

const IslandMessage = UiSchema.TaggedEnum({
  SyncedShellModal: { open: Schema.Boolean },
  OpenedPalette: {},
  ToggledPalette: {},
  ClosedPalette: {},
  ToggledThemeFromPalette: {},
  SignedOutFromPalette: {},
  JumpedSection: { section: WorkspaceSectionSchema },
});

const sectionKeyBindings = workspaceSections.map((spec) => ({
  keys: ["g", spec.shortcutKey] as const,
  message: IslandMessage.JumpedSection({ section: spec.section }),
}));

/**
 * Isolated sibling island owning global keyboard shortcuts (`⌘K`, `G then *`)
 * and the Command Palette Dialog. Reads `ShellUiProvider` and `ThemeProvider`
 * so opening/typing in `⌘K` never re-renders `<main>`.
 */
export const CommandPaletteIsland = Html.component({
  name: "CommandPaletteIsland",
  props: IslandProps,
  model: Schema.Struct({ shellModalOpen: Schema.Boolean }),
  message: IslandMessage,
  reads: {
    shell: {
      owner: ShellUiProvider,
      onChange: (shell) =>
        IslandMessage.SyncedShellModal({
          open: shell.paletteOpen || shell.mobileDrawerOpen,
        }),
    },
    theme: ThemeProvider,
    auth: { owner: AuthProvider, optional: true },
  },
}).make({
  init: () => ({ shellModalOpen: false }),
  update: {
    SyncedShellModal: ($, { open }) =>
      $.model.shellModalOpen === open ? $.model : $.evolve({ shellModalOpen: open }),
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
    ToggledPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.TogglePalette()),
    ClosedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.ClosePalette()),
    ToggledThemeFromPalette: ($) =>
      $.send(ThemeProvider, ThemeMessage.Toggled()).send(
        ShellUiProvider,
        ShellUiMessage.ClosePalette(),
      ),
    SignedOutFromPalette: ($) =>
      $.send(ShellUiProvider, ShellUiMessage.ClosePalette()).send(
        AuthProvider,
        AuthMessage.SignOutRequested(),
      ),
    JumpedSection: ($, { section }) =>
      $.send(ShellUiProvider, ShellUiMessage.ClosePalette()).run(
        Router.push(AppRoute, sectionRoute($.props.workspace, section)).pipe(Command.asNoop),
      ),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.keySequences(
      [
        {
          key: "k",
          mod: true,
          // Allow ⌘K to close itself or replace the shell sidebar drawer,
          // without stacking over unrelated modal dialogs inside `<main>`.
          whileModal: model.shellModalOpen,
          whileTyping: true,
          message: IslandMessage.ToggledPalette(),
        },
        ...sectionKeyBindings,
      ],
      { preventDefault: true },
    ),
  ],
  view: (h) => {
    const { paletteOpen, paletteOpenSeq } = h.reads.shell;
    const isDark = h.reads.theme === "dark";
    const isSignedIn = h.reads.auth?.status === "signed-in";

    return Dialog(h, {
      key: "command-palette-dialog",
      props: { open: paletteOpen },
      onEmit: {
        RequestedOpen: () => IslandMessage.OpenedPalette(),
        RequestedClose: () => IslandMessage.ClosedPalette(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div.class("contents").children(
          dialog.portal(h.div)?.children(
            DialogBackdrop(h, dialog, { subtle: true }),
            DialogViewport(h, dialog, { align: "top" }).children(
              DialogPopup(h, dialog, { variant: "palette" }).children(
                DialogTitle(h, dialog, { class: "sr-only" }).children(t("palette.label")),
                PaletteBody(h, {
                  key: `palette-body-${paletteOpenSeq}`,
                  props: { workspace: h.props.workspace, isDark, isSignedIn },
                  onEmit: {
                    Closed: () => IslandMessage.ClosedPalette(),
                    RequestedNavigate: ({ section }) => IslandMessage.JumpedSection({ section }),
                    RequestedToggleTheme: () => IslandMessage.ToggledThemeFromPalette(),
                    RequestedSignOut: () => IslandMessage.SignedOutFromPalette(),
                  },
                }),
              ),
            ),
          ),
        ),
    });
  },
});
