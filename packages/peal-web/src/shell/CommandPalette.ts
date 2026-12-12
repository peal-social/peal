import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Combobox, Dialog } from "effect/ui/kit";
import fuzzysort from "fuzzysort";
import {
  BarChart3,
  Calendar,
  FileEdit,
  Image,
  Inbox,
  LayoutList,
  Moon,
  Radio,
  Search,
  Settings,
  Sparkles,
  Sun,
} from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { AppRoute, sectionRoute, WorkspaceSectionSchema, type WorkspaceSection } from "#routes";
import { ShellUiMessage, ShellUiProvider, ThemeMessage, ThemeProvider } from "#shell/providers";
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
    | { readonly _tag: "ToggleTheme" };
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

const buildActions = (isDark: boolean): ReadonlyArray<PaletteAction> => [
  {
    id: "nav:posts",
    label: t("palette.goTo", { section: t("nav.posts") }),
    keywords: "posts publishing schedule queue",
    group: t("palette.group.navigation"),
    shortcut: ["G", "P"],
    iconNode: LayoutList,
    kind: { _tag: "Navigate", section: "posts" },
  },
  {
    id: "nav:inbox",
    label: t("palette.goTo", { section: t("nav.inbox") }),
    keywords: "inbox comments messages mentions",
    group: t("palette.group.navigation"),
    shortcut: ["G", "I"],
    iconNode: Inbox,
    kind: { _tag: "Navigate", section: "inbox" },
  },
  {
    id: "nav:calendar",
    label: t("palette.goTo", { section: t("nav.calendar") }),
    keywords: "calendar schedule timeline week month",
    group: t("palette.group.navigation"),
    shortcut: ["G", "L"],
    iconNode: Calendar,
    kind: { _tag: "Navigate", section: "calendar" },
  },
  {
    id: "nav:drafts",
    label: t("palette.goTo", { section: t("nav.drafts") }),
    keywords: "drafts composing writing",
    group: t("palette.group.navigation"),
    shortcut: ["G", "D"],
    iconNode: FileEdit,
    kind: { _tag: "Navigate", section: "drafts" },
  },
  {
    id: "nav:channels",
    label: t("palette.goTo", { section: t("nav.channels") }),
    keywords: "channels social accounts connect platforms",
    group: t("palette.group.navigation"),
    shortcut: ["G", "C"],
    iconNode: Radio,
    kind: { _tag: "Navigate", section: "channels" },
  },
  {
    id: "nav:media",
    label: t("palette.goTo", { section: t("nav.media") }),
    keywords: "media library images videos assets",
    group: t("palette.group.navigation"),
    shortcut: ["G", "M"],
    iconNode: Image,
    kind: { _tag: "Navigate", section: "media" },
  },
  {
    id: "nav:analytics",
    label: t("palette.goTo", { section: t("nav.analytics") }),
    keywords: "analytics metrics reach engagement",
    group: t("palette.group.navigation"),
    shortcut: ["G", "N"],
    iconNode: BarChart3,
    kind: { _tag: "Navigate", section: "analytics" },
  },
  {
    id: "nav:agent",
    label: t("palette.goTo", { section: t("nav.agent") }),
    keywords: "agent ai assistant automation",
    group: t("palette.group.navigation"),
    shortcut: ["G", "A"],
    iconNode: Sparkles,
    kind: { _tag: "Navigate", section: "agent" },
  },
  {
    id: "nav:settings",
    label: t("palette.goTo", { section: t("nav.settings") }),
    keywords: "settings workspace preferences billing members",
    group: t("palette.group.navigation"),
    shortcut: ["G", "S"],
    iconNode: Settings,
    kind: { _tag: "Navigate", section: "settings" },
  },
  {
    id: "action:theme",
    label: isDark ? t("theme.switchToLight") : t("theme.switchToDark"),
    keywords: "theme appearance dark light mode color",
    group: t("palette.group.actions"),
    iconNode: isDark ? Sun : Moon,
    kind: { _tag: "ToggleTheme" },
  },
];

// Stable per-theme action catalogs so WeakMap prepared targets stay hot.
const darkActions = buildActions(true);
const lightActions = buildActions(false);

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
});

const PaletteBodyEvents = UiSchema.TaggedEnum({
  Closed: {},
  RequestedNavigate: { section: WorkspaceSectionSchema },
  RequestedToggleTheme: {},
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
      const actions = $.props.isDark ? darkActions : lightActions;
      const found = actions.find((item) => item.id === id);
      if (found === undefined) {
        return $.emit(PaletteBodyEvents.Closed());
      }
      if (found.kind._tag === "ToggleTheme") {
        return $.emit(PaletteBodyEvents.RequestedToggleTheme());
      }
      return $.emit(PaletteBodyEvents.RequestedNavigate({ section: found.kind.section }));
    },
  },
  view: (h, model) => {
    const actions = h.props.isDark ? darkActions : lightActions;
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
        filteredItems: comboboxItems,
        autoHighlight: true,
        highlightItemOnHover: true,
        loopFocus: true,
        placeholder: t("palette.placeholder"),
      },
      onEmit: (event) => {
        switch (event._tag) {
          case "RequestedInputValue":
            return PaletteBodyMessage.UpdatedQuery({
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
                          : [h.span.class("text-[10px]").children("then"), Kbd(h).children(key)],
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
                  autocomplete: "off",
                  spellcheck: "false",
                })
                .class(
                  "h-10 w-full min-w-0 border-0 bg-transparent text-[13px] text-ink-primary " +
                    "placeholder:text-ink-tertiary focus:outline-none",
                ),
            ),
            Kbd(h, { class: "ml-2 shrink-0" }).children("Esc"),
          ),
          cb.list(h.div.class("flex-1 overflow-y-auto py-1.5 outline-none")).children(
            ...cb.groups.map((group) => {
              if (group.key === undefined) {
                return h.div
                  .class("contents")
                  .children(...group.items.map((item) => renderItem(item.value)));
              }
              return cb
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
                );
            }),
          ),
          // Keep empty status region unconditionally mounted for assistive tech.
          cb
            .empty(
              h.div.class(cn("px-4 py-8 text-center text-xs text-ink-tertiary", "empty:hidden")),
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
  ToggledPalette: {},
  ClosedPalette: {},
  ToggledThemeFromPalette: {},
  JumpedSection: { section: WorkspaceSectionSchema },
});

/**
 * Isolated sibling island owning global keyboard shortcuts (`⌘K`, `G then *`)
 * and the Command Palette Dialog. Reads `ShellUiProvider` and `ThemeProvider`
 * so opening/typing in `⌘K` never re-renders `<main>`.
 */
export const CommandPaletteIsland = Html.component({
  name: "CommandPaletteIsland",
  props: IslandProps,
  model: Schema.Null,
  message: IslandMessage,
  reads: { shell: ShellUiProvider, theme: ThemeProvider },
}).make({
  init: () => null,
  update: {
    ToggledPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.TogglePalette()),
    ClosedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.ClosePalette()),
    ToggledThemeFromPalette: ($) =>
      $.send(ThemeProvider, ThemeMessage.Toggled()).send(
        ShellUiProvider,
        ShellUiMessage.ClosePalette(),
      ),
    JumpedSection: ($, { section }) =>
      $.send(ShellUiProvider, ShellUiMessage.ClosePalette()).run(
        Router.push(AppRoute, sectionRoute($.props.workspace, section)).pipe(Command.asNoop),
      ),
  },
  subscriptions: () => [
    HtmlSubscription.keySequences(
      [
        {
          key: "k",
          mod: true,
          whileModal: true,
          whileTyping: true,
          message: IslandMessage.ToggledPalette(),
        },
        {
          keys: ["g", "p"],
          message: IslandMessage.JumpedSection({ section: "posts" }),
        },
        {
          keys: ["g", "i"],
          message: IslandMessage.JumpedSection({ section: "inbox" }),
        },
        {
          keys: ["g", "l"],
          message: IslandMessage.JumpedSection({ section: "calendar" }),
        },
        {
          keys: ["g", "d"],
          message: IslandMessage.JumpedSection({ section: "drafts" }),
        },
        {
          keys: ["g", "c"],
          message: IslandMessage.JumpedSection({ section: "channels" }),
        },
        {
          keys: ["g", "m"],
          message: IslandMessage.JumpedSection({ section: "media" }),
        },
        {
          keys: ["g", "n"],
          message: IslandMessage.JumpedSection({ section: "analytics" }),
        },
        {
          keys: ["g", "a"],
          message: IslandMessage.JumpedSection({ section: "agent" }),
        },
        {
          keys: ["g", "s"],
          message: IslandMessage.JumpedSection({ section: "settings" }),
        },
      ],
      { preventDefault: true },
    ),
  ],
  view: (h) => {
    const { paletteOpen, paletteOpenSeq } = h.reads.shell;
    const isDark = h.reads.theme === "dark";

    return Dialog(h, {
      key: "command-palette-dialog",
      props: { open: paletteOpen },
      onEmit: {
        RequestedOpen: () => IslandMessage.ToggledPalette(),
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
                  props: { workspace: h.props.workspace, isDark },
                  onEmit: {
                    Closed: () => IslandMessage.ClosedPalette(),
                    RequestedNavigate: ({ section }) => IslandMessage.JumpedSection({ section }),
                    RequestedToggleTheme: () => IslandMessage.ToggledThemeFromPalette(),
                  },
                }),
              ),
            ),
          ),
        ),
    });
  },
});
