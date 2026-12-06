import type { Html } from "effect/ui/html";
import { uiDialog } from "../overlays";
import { uiKbdSequence } from "../primitives";

export interface ShortcutRowItem {
  readonly keys: readonly string[];
  readonly label: string;
}

export interface ShortcutGroupItem {
  readonly id: string;
  readonly title: string;
  readonly rows: readonly ShortcutRowItem[];
}

/**
 * Keyboard shortcuts cheatsheet dialog (`?` / `mod+/`) backed by `uiDialog`
 * and `uiKbdSequence`. Accepts pre-localized, permission-filtered groups
 * collected from active scopes so zero hardcoded English strings live here.
 */
export const uiShortcutSheet = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly title: string;
    readonly description?: string;
    readonly closeLabel?: string;
    readonly groups: readonly ShortcutGroupItem[];
    readonly onClose: () => Msg;
  },
) =>
  uiDialog(h, {
    ...(options.closeLabel !== undefined ? { closeLabel: options.closeLabel } : {}),
    content: h.div
      .attr("data-slot", "shortcut-sheet")
      .class("grid max-h-96 grid-cols-1 gap-4 overflow-y-auto pr-1 sm:grid-cols-2")
      .children(
        ...options.groups
          .filter((group) => group.rows.length > 0)
          .map((group) =>
            h.section
              .attr("data-slot", "shortcut-group")
              .class("flex flex-col gap-1.5")
              .children(
                h.h3
                  .class("text-xs font-medium tracking-wide text-ink-tertiary uppercase")
                  .children(group.title),
                h.ul
                  .class("flex flex-col gap-0.5")
                  .children(
                    ...group.rows.map((row) =>
                      h.li
                        .attr("data-slot", "shortcut-row")
                        .class(
                          "flex h-7 items-center justify-between gap-3 rounded-md px-1.5 text-xs hover:bg-surface-2",
                        )
                        .children(
                          h.span.class("truncate text-ink-muted").children(row.label),
                          uiKbdSequence(h, row.keys),
                        ),
                    ),
                  ),
              ),
          ),
      ),
    ...(options.description !== undefined ? { description: options.description } : {}),
    key: options.key,
    onClose: options.onClose,
    open: options.open,
    title: options.title,
  });
