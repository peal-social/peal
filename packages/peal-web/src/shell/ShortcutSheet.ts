import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { X } from "lucide";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import { workspaceSections } from "#shell/sections";
import { Button } from "#ui/button";
import {
  DialogBackdrop,
  DialogDescription,
  DialogPopup,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Kbd } from "#ui/kbd";

interface ShortcutRow {
  readonly labelKey: MessageKey;
  readonly keys: ReadonlyArray<string>;
}

const generalShortcuts: ReadonlyArray<ShortcutRow> = [
  { labelKey: "palette.label", keys: ["⌘", "K"] },
  { labelKey: "nav.toggleSidebar", keys: ["["] },
  { labelKey: "shortcuts.open", keys: ["?", "⌘/"] },
  { labelKey: "common.filter", keys: ["F"] },
  { labelKey: "common.inspector", keys: ["⌘", "I"] },
];

const listShortcuts: ReadonlyArray<ShortcutRow> = [
  { labelKey: "shortcuts.createItem", keys: ["C"] },
  { labelKey: "shortcuts.nextRow", keys: ["J"] },
  { labelKey: "shortcuts.prevRow", keys: ["K"] },
  { labelKey: "shortcuts.toggleSelect", keys: ["X"] },
  { labelKey: "shortcuts.openDetails", keys: ["O"] },
];

const calendarShortcuts: ReadonlyArray<ShortcutRow> = [
  { labelKey: "shortcuts.calendarToday", keys: ["T"] },
  { labelKey: "shortcuts.calendarMonth", keys: ["M"] },
  { labelKey: "shortcuts.calendarWeek", keys: ["W"] },
];

const ShortcutSheetMsg = UiSchema.TaggedEnum({
  SyncedOpen: { open: Schema.Boolean },
  Toggled: {},
  Closed: {},
});

/**
 * Isolated keyboard shortcuts reference dialog, triggered from the Help menu
 * or via `?` / `⌘/`. Reads `ShellUiProvider` directly so opening/closing never
 * re-renders `<main>` screens.
 */
export const ShortcutSheet = Html.component({
  name: "ShortcutSheet",
  restore: false,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ShortcutSheetMsg,
  reads: {
    shell: {
      provider: ShellUiProvider,
      onChange: (shell) => ShortcutSheetMsg.SyncedOpen({ open: shell.shortcutsOpen }),
    },
  },
}).make({
  init: () => ({ open: false }),
  update: {
    SyncedOpen: ($, { open }) => ($.model.open === open ? $.model : $.evolve({ open })),
    Toggled: ($) => $.send(ShellUiProvider, ShellUiMessage.ToggleShortcuts()),
    Closed: ($) => $.send(ShellUiProvider, ShellUiMessage.CloseShortcuts()),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.keySequences(
      [
        {
          key: "?",
          whileModal: model.open,
          message: ShortcutSheetMsg.Toggled(),
        },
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
  view: (h) => {
    const open = h.reads.shell.shortcutsOpen;

    const renderGroup = (heading: string, rows: ReadonlyArray<ShortcutRow>) =>
      h.section.class("flex flex-col gap-1.5").children(
        h.h3.class("m-0 text-xs font-medium text-ink-tertiary select-none").children(heading),
        h.ul.class("m-0 flex list-none flex-col gap-1 p-0").children(
          ...rows.map((row) =>
            h.li
              .key(row.labelKey)
              .class(
                "flex items-center justify-between gap-3 rounded-control px-2 py-1.5 text-[13px] text-ink-secondary",
              )
              .children(
                h.span.class("min-w-0 truncate").children(t(row.labelKey)),
                h.span
                  .class("flex shrink-0 items-center gap-1")
                  .children(...row.keys.map((key) => Kbd(h).children(key))),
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
        dialog.portal(h.div)?.children(
          DialogBackdrop(h, dialog, { subtle: true }),
          DialogViewport(h, dialog).children(
            DialogPopup(h, dialog, { class: "max-w-[500px] p-0" }).children(
              h.div
                .class(
                  "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-4 py-3",
                )
                .children(
                  h.div
                    .class("flex min-w-0 flex-col gap-0.5")
                    .children(
                      DialogTitle(h, dialog, { class: "text-sm font-medium" }).children(
                        t("shortcuts.title"),
                      ),
                      DialogDescription(h, dialog, { class: "text-xs" }).children(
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
              h.div
                .attrs({ tabindex: "0" })
                .class(
                  "grid max-h-[70dvh] grid-cols-1 gap-5 overflow-y-auto p-4 outline-none " +
                    "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand tablet:grid-cols-2",
                )
                .children(
                  h.div
                    .class("flex flex-col gap-4")
                    .children(
                      renderGroup(t("shortcuts.group.general"), generalShortcuts),
                      renderGroup(t("shortcuts.group.list"), listShortcuts),
                      renderGroup(t("shortcuts.group.calendar"), calendarShortcuts),
                    ),
                  h.section.class("flex flex-col gap-1.5").children(
                    h.h3
                      .class("m-0 text-xs font-medium text-ink-tertiary select-none")
                      .children(t("palette.group.navigation")),
                    h.ul.class("m-0 flex list-none flex-col gap-1 p-0").children(
                      ...[
                        ...workspaceSections.map((spec) => ({
                          key: `nav-${spec.section}`,
                          label: t(spec.labelKey),
                          shortcutKey: spec.shortcutKey.toUpperCase(),
                        })),
                        {
                          key: "nav-posts-calendar",
                          label: t("posts.layout.calendar"),
                          shortcutKey: "L",
                        },
                        {
                          key: "nav-posts-drafts",
                          label: t("posts.tab.drafts"),
                          shortcutKey: "D",
                        },
                      ].map((entry) =>
                        h.li
                          .key(entry.key)
                          .class(
                            "flex items-center justify-between gap-3 rounded-control px-2 py-1.5 text-[13px] text-ink-secondary",
                          )
                          .children(
                            h.span.class("min-w-0 truncate").children(entry.label),
                            h.span
                              .class(
                                "flex shrink-0 items-center gap-1 text-[11px] text-ink-tertiary",
                              )
                              .children(
                                Kbd(h).children("G"),
                                h.span.class("text-[10px]").children(t("palette.then")),
                                Kbd(h).children(entry.shortcutKey),
                              ),
                          ),
                      ),
                    ),
                  ),
                ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
