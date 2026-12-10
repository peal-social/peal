import type { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { X } from "lucide";
import { icon } from "../icon";
import { buttonClasses, uiEmptyState, uiKbdSequence, uiSearchField } from "../primitives";

export interface ShortcutRowItem {
  readonly keys: readonly string[];
  readonly label: string;
}

export interface ShortcutGroupItem {
  readonly id: string;
  readonly title: string;
  readonly rows: readonly ShortcutRowItem[];
}

const normalize = (text: string): string => text.trim().toLowerCase();

/**
 * The groups whose rows match `query`, by their label or their keys (`g p`,
 * `gp` and `⌘k` all match), each keeping only its matching rows. An empty
 * query keeps every row; a group left with no row goes.
 */
export const filterShortcutGroups = (
  groups: readonly ShortcutGroupItem[],
  query: string,
): readonly ShortcutGroupItem[] => {
  const needle = normalize(query);

  return groups
    .map((group) => ({
      ...group,
      rows:
        needle === ""
          ? group.rows
          : group.rows.filter((row) => {
              const keys = row.keys.map(normalize);

              return (
                normalize(row.label).includes(needle) ||
                keys.join(" ").includes(needle) ||
                keys.join("").includes(needle.replaceAll(" ", ""))
              );
            }),
    }))
    .filter((group) => group.rows.length > 0);
};

// DESIGN.md, Dialogs: Keyboard shortcuts sheet. From `sm` up a sheet 360px
// wide, 12px from the viewport's top, end and bottom; below `sm` a full-width
// bottom drawer, as `uiDrawer`'s.
const sheetViewportClass =
  "fixed inset-0 z-50 flex items-end justify-center sm:items-stretch sm:justify-end sm:p-(--shortcut-sheet-inset)";

const sheetPopupClass =
  "overlay-motion relative flex max-h-(--shortcut-sheet-drawer-max-height) w-full flex-col rounded-t-overlay border-t border-hairline bg-popover text-popover-foreground shadow-dialog outline-none sm:max-h-full sm:w-(--shortcut-sheet-width) sm:rounded-overlay sm:border sm:shadow-overlay";

/**
 * The keyboard shortcuts sheet (`mod+/`, or Keyboard shortcuts on the command
 * palette's Help page), over `effect/ui/kit`'s `Dialog`: its search field,
 * the first field, takes focus when it opens; typing filters the rows by
 * their label or their keys; Escape clears a query first, then closes, and
 * focus goes back to what opened it. Takes pre-localized,
 * permission-filtered groups, so no English string lives here.
 */
export const uiShortcutSheet = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly title: string;
    readonly closeLabel?: string;
    readonly query: string;
    readonly searchLabel: string;
    /** What the sheet says when no row matches the query. */
    readonly emptyText: string;
    /** "then", between the keys of a sequence, in the page's language. */
    readonly thenLabel?: string;
    readonly groups: readonly ShortcutGroupItem[];
    readonly onQueryChange: (query: string) => Msg;
    readonly onClose: () => Msg;
  },
) => {
  const groups = filterShortcutGroups(options.groups, options.query);

  return Dialog(h, {
    key: options.key,
    onEmit: (event) => {
      if (event._tag !== "RequestedClose") {
        return undefined;
      }

      // Escape clears a query first; the next one closes the sheet.
      return event.reason === "escape-key" && options.query !== ""
        ? options.onQueryChange("")
        : options.onClose();
    },
    props: { open: options.open },
    view: (dialog) =>
      dialog.portal(h.div)?.children(
        dialog.backdrop(
          h.div
            .attrs({ "data-size": "sheet", "data-slot": "shortcut-sheet-backdrop" })
            .class("modal-backdrop z-50"),
        ),
        dialog
          .viewport(h.div.attr("data-slot", "shortcut-sheet-viewport").class(sheetViewportClass))
          .children(
            dialog
              .popup(
                h.div
                  .attrs({ "data-size": "sheet", "data-slot": "shortcut-sheet" })
                  .class(sheetPopupClass),
              )
              .children(
                // The search field comes before the close button, so the
                // kit's first-field focus lands in it.
                h.div.class("flex shrink-0 flex-col gap-4 px-5.25 pt-5.25").children(
                  dialog
                    .title(
                      h.h2
                        .attr("data-slot", "shortcut-sheet-title")
                        .class("pe-10 text-regular leading-5.75 font-semibold text-foreground"),
                    )
                    .children(options.title),
                  uiSearchField(h, {
                    ariaLabel: options.searchLabel,
                    onUpdate: options.onQueryChange,
                    placeholder: options.searchLabel,
                    size: "large",
                    value: options.query,
                  }),
                ),
                h.div
                  .attr("data-slot", "shortcut-sheet-list")
                  .class("min-h-0 flex-1 overflow-y-auto px-5.25 pb-5.25")
                  .children(
                    groups.length === 0
                      ? uiEmptyState(h, {
                          headingLevel: 3,
                          title: options.emptyText,
                          variant: "list",
                        })
                      : groups.map((group) =>
                          h.section
                            .attr("data-slot", "shortcut-group")
                            .class("pt-6")
                            .children(
                              h.h3
                                .class("h-6 text-ui font-medium text-foreground")
                                .children(group.title),
                              h.dl.class("flex flex-col").children(
                                ...group.rows.map((row) =>
                                  h.div
                                    .attr("data-slot", "shortcut-row")
                                    .class("flex h-8.75 items-center justify-between gap-2")
                                    .children(
                                      h.dt
                                        .class(
                                          "min-w-0 truncate text-ui font-medium text-ink-muted",
                                        )
                                        .children(row.label),
                                      h.dd
                                        .class("flex shrink-0 justify-end")
                                        .children(
                                          uiKbdSequence(
                                            h,
                                            row.keys,
                                            undefined,
                                            "default",
                                            options.thenLabel,
                                          ),
                                        ),
                                    ),
                                ),
                              ),
                            ),
                        ),
                  ),
                dialog
                  .close(
                    h.button
                      .attrs({
                        "aria-label": options.closeLabel ?? "Close",
                        "data-slot": "dialog-close",
                      })
                      .class(buttonClasses("ghost", "icon-sm", "absolute end-5.25 top-[18.5px]")),
                  )
                  .children(icon(h, X, "size-4")),
              ),
          ),
      ) ?? h.div.class("hidden"),
  });
};
