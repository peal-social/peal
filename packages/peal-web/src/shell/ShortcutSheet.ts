import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Search, X } from "lucide";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import { workspaceSections } from "#shell/sections";
import { Button } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogDescription,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Input } from "#ui/input";
import { Kbd } from "#ui/kbd";

interface ShortcutItem {
  readonly id: string;
  readonly label: string;
  readonly keys: ReadonlyArray<string>;
  readonly joinWithThen?: boolean | undefined;
}

interface ShortcutGroup {
  readonly id: string;
  readonly heading: string;
  readonly items: ReadonlyArray<ShortcutItem>;
}

const buildShortcutGroups = (): ReadonlyArray<ShortcutGroup> => [
  {
    id: "general",
    heading: t("shortcuts.group.general"),
    items: [
      { id: "palette", label: t("palette.label"), keys: ["⌘", "K"] },
      { id: "sidebar", label: t("nav.toggleSidebar"), keys: ["["] },
      { id: "help", label: t("shortcuts.openHelp"), keys: ["?"] },
      { id: "shortcuts", label: t("shortcuts.open"), keys: ["⌘", "/"] },
      { id: "filter", label: t("common.filter"), keys: ["F"] },
      { id: "inspector", label: t("common.inspector"), keys: ["⌘", "I"] },
    ],
  },
  {
    id: "list",
    heading: t("shortcuts.group.list"),
    items: [
      { id: "create", label: t("shortcuts.createItem"), keys: ["C"] },
      { id: "next", label: t("shortcuts.nextRow"), keys: ["J"] },
      { id: "prev", label: t("shortcuts.prevRow"), keys: ["K"] },
      { id: "select-all", label: t("shortcuts.selectAll"), keys: ["⌘", "A"] },
      { id: "extend-selection", label: t("shortcuts.extendSelection"), keys: ["⇧", "J"] },
      { id: "toggle-select", label: t("shortcuts.toggleSelect"), keys: ["X"] },
      { id: "clear-selection", label: t("shortcuts.clearSelection"), keys: ["Esc"] },
      { id: "open-details", label: t("shortcuts.openDetails"), keys: ["O"] },
    ],
  },
  {
    id: "calendar",
    heading: t("shortcuts.group.calendar"),
    items: [
      { id: "cal-today", label: t("shortcuts.calendarToday"), keys: ["T"] },
      { id: "cal-month", label: t("shortcuts.calendarMonth"), keys: ["M"] },
      { id: "cal-week", label: t("shortcuts.calendarWeek"), keys: ["W"] },
    ],
  },
  {
    id: "navigation",
    heading: t("palette.group.navigation"),
    items: [
      ...workspaceSections.map((spec) => ({
        id: `nav-${spec.section}`,
        label: t(spec.labelKey),
        keys: ["G", spec.shortcutKey.toUpperCase()],
        joinWithThen: true,
      })),
      {
        id: "nav-posts-calendar",
        label: t("posts.layout.calendar"),
        keys: ["G", "L"],
        joinWithThen: true,
      },
      {
        id: "nav-posts-drafts",
        label: t("posts.tab.drafts"),
        keys: ["G", "D"],
        joinWithThen: true,
      },
    ],
  },
];

const ShortcutSheetMsg = UiSchema.TaggedEnum({
  SyncedOpen: { open: Schema.Boolean },
  QueryChanged: { query: Schema.String },
  Toggled: {},
  Closed: {},
});

/**
 * Floating right-hand searchable keyboard shortcuts sheet triggered via `⌘/`
 * or from the Help menu (`?`). Reads `ShellUiProvider` directly so toggling
 * or filtering never re-renders `<main>` screens.
 */
export const ShortcutSheet = Html.component({
  name: "ShortcutSheet",
  restore: false,
  model: Schema.Struct({
    open: Schema.Boolean,
    query: Schema.String,
  }),
  message: ShortcutSheetMsg,
  reads: {
    shell: {
      provider: ShellUiProvider,
      onChange: (shell) => ShortcutSheetMsg.SyncedOpen({ open: shell.shortcutsOpen }),
    },
  },
}).make({
  init: () => ({ open: false, query: "" }),
  update: {
    SyncedOpen: ($, { open }) => {
      if ($.model.open === open && (open || $.model.query === "")) {
        return $.model;
      }
      return $.evolve({ open, query: open ? $.model.query : "" });
    },

    QueryChanged: ($, { query }) => ($.model.query === query ? $.model : $.evolve({ query })),

    Toggled: ($) => $.send(ShellUiProvider, ShellUiMessage.ToggleShortcuts()),

    Closed: ($) => $.evolve({ query: "" }).send(ShellUiProvider, ShellUiMessage.CloseShortcuts()),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.keySequences(
      [
        {
          key: "/",
          mod: true,
          whileModal: model.open,
          whileTyping: true,
          message: ShortcutSheetMsg.Toggled(),
        },
      ],
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const open = h.reads.shell.shortcutsOpen;
    const needle = model.query.trim().toLowerCase();
    const groups = buildShortcutGroups()
      .map((group) => ({
        ...group,
        items:
          needle === ""
            ? group.items
            : group.items.filter(
                (item) =>
                  item.label.toLowerCase().includes(needle) ||
                  group.heading.toLowerCase().includes(needle) ||
                  item.keys.join(" ").toLowerCase().includes(needle),
              ),
      }))
      .filter((group) => group.items.length > 0);

    const renderGroup = (group: ShortcutGroup) =>
      h.section
        .key(group.id)
        .class("flex flex-col gap-1")
        .children(
          h.h3
            .class("m-0 px-2 pb-1 text-[11px] font-medium text-ink-tertiary select-none")
            .children(group.heading),
          h.ul.class("m-0 flex list-none flex-col gap-0.5 p-0").children(
            ...group.items.map((item) =>
              h.li
                .key(item.id)
                .class(
                  "flex items-center justify-between gap-3 rounded-control px-2 py-1.5 text-[13px] text-ink-secondary",
                )
                .children(
                  h.span.class("min-w-0 truncate").children(item.label),
                  h.span
                    .class("flex shrink-0 items-center gap-1 text-[11px] text-ink-tertiary")
                    .children(
                      ...item.keys.flatMap((key, index) =>
                        index === 0 || item.joinWithThen !== true
                          ? [Kbd(h).children(key)]
                          : [
                              h.span.class("text-[10px]").children(t("palette.then")),
                              Kbd(h).children(key),
                            ],
                      ),
                    ),
                ),
            ),
          ),
        );

    return Dialog(h, {
      key: "shortcuts-dialog",
      props: { open },
      onEmit: {
        RequestedOpen: () => ShortcutSheetMsg.Toggled(),
        RequestedClose: () => ShortcutSheetMsg.Closed(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        DialogPortal(h, dialog)?.children(
          DialogBackdrop(h, dialog, { subtle: true }),
          DialogViewport(h, dialog, { align: "right" }).children(
            DialogPopup(h, dialog, { variant: "sheet-right" }).children(
              h.div
                .class(
                  "flex shrink-0 items-center justify-between gap-2 border-b-[0.5px] border-hairline px-4 py-3",
                )
                .children(
                  h.div
                    .class("min-w-0")
                    .children(
                      DialogTitle(h, dialog, { class: "text-[13px] font-medium" }).children(
                        t("shortcuts.title"),
                      ),
                      DialogDescription(h, dialog, { class: "sr-only" }).children(
                        t("shortcuts.description"),
                      ),
                    ),
                  Button(h, {
                    variant: "pill-ghost",
                    size: "icon-xs",
                    onPress: ShortcutSheetMsg.Closed(),
                  })
                    .attr("aria-label", t("common.close"))
                    .children(icon(h, X, { class: "size-3.5" })),
                ),
              h.div.class("shrink-0 border-b-[0.5px] border-hairline px-3 py-2.5").children(
                h.div.class("relative flex items-center").children(
                  icon(h, Search, {
                    class: "pointer-events-none absolute left-2.5 size-3.5 text-ink-tertiary",
                  }),
                  Input(h, {
                    class: "h-7 pl-8 text-xs",
                    props: { value: model.query },
                    element: h.input.key("shortcuts-search-input").attrs({
                      type: "search",
                      placeholder: t("shortcuts.searchPlaceholder"),
                      "aria-label": t("shortcuts.searchPlaceholder"),
                      autofocus: "",
                    }),
                    onUpdate: ({ value }) => ShortcutSheetMsg.QueryChanged({ query: value }),
                  }),
                ),
              ),
              h.div
                .attrs({ tabindex: "0" })
                .class(
                  "flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-3 outline-none " +
                    "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand",
                )
                .children(
                  groups.length === 0
                    ? h.p
                        .class("m-0 px-2 py-8 text-center text-xs text-ink-tertiary")
                        .children(t("shortcuts.empty"))
                    : groups.map(renderGroup),
                ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
