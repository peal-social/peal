import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Subscription, UiSchema } from "effect/ui";
import { Html, type HtmlKeyboard } from "effect/ui/html";
import { stepActiveItemId } from "#collection/CollectionList";
import { toggleArrayValue } from "#collection/model";
import {
  SelectionActionsMessage,
  SelectionActionsProvider,
  SelectionContextSchema,
} from "#shell/providers";

/**
 * Selects every currently visible item ID in display order (`⌘A` / `Ctrl+A`).
 */
export const selectAllVisibleIds = (visibleIds: ReadonlyArray<string>): Array<string> => [
  ...visibleIds,
];

/**
 * Toggles a single item ID in the selection set (`X` or row checkbox).
 */
export const toggleSelectedId = (selectedIds: ReadonlyArray<string>, id: string): Array<string> => [
  ...toggleArrayValue(selectedIds, id),
];

/**
 * Extends selection across the contiguous visible range `[anchorId .. targetId]`
 * (`Shift+Click`). Preserves any already-selected IDs outside the range and
 * falls back to toggling `targetId` when no valid anchor exists.
 */
export const selectRangeIds = (
  visibleIds: ReadonlyArray<string>,
  selectedIds: ReadonlyArray<string>,
  anchorId: string | null,
  targetId: string,
): Array<string> => {
  const targetIdx = visibleIds.indexOf(targetId);
  if (targetIdx === -1) {
    return [...selectedIds];
  }
  const anchorIdx = anchorId === null ? -1 : visibleIds.indexOf(anchorId);
  if (anchorIdx === -1) {
    return selectedIds.includes(targetId) ? [...selectedIds] : [...selectedIds, targetId];
  }
  const start = Math.min(anchorIdx, targetIdx);
  const end = Math.max(anchorIdx, targetIdx);
  const selectedSet = new Set(selectedIds);
  for (let i = start; i <= end; i++) {
    selectedSet.add(visibleIds[i]!);
  }
  return visibleIds.filter((id) => selectedSet.has(id));
};

export interface ExtendedSelectionResult {
  readonly activeId: string | null;
  readonly selectedIds: Array<string>;
}

/**
 * Steps the active row by `delta` (`Shift+J`/`Shift+K`/`Shift+ArrowDown`/`Shift+ArrowUp`)
 * while adding both the previous active item and the stepped item to the selection set.
 */
export const extendSelectionStep = (
  visibleIds: ReadonlyArray<string>,
  selectedIds: ReadonlyArray<string>,
  currentId: string | null,
  delta: 1 | -1,
): ExtendedSelectionResult => {
  if (visibleIds.length === 0) {
    return { activeId: null, selectedIds: [] };
  }
  const fallbackAnchor = delta > 0 ? visibleIds[0]! : visibleIds[visibleIds.length - 1]!;
  const anchor = currentId !== null && visibleIds.includes(currentId) ? currentId : fallbackAnchor;
  const nextId = stepActiveItemId(visibleIds, anchor, delta);
  if (nextId === null) {
    return { activeId: anchor, selectedIds: [...selectedIds] };
  }
  return {
    activeId: nextId,
    selectedIds: selectRangeIds(visibleIds, selectedIds, anchor, nextId),
  };
};

export interface CollectionShortcutsOptions<Msg> {
  readonly listEnabled?: boolean | undefined;
  readonly onStep?: ((delta: 1 | -1) => Msg) | undefined;
  readonly onExtendSelection?: ((delta: 1 | -1) => Msg) | undefined;
  readonly onSelectAll?: Msg | undefined;
  readonly onToggleSelect?: Msg | undefined;
  readonly onOpenDetails?: Msg | undefined;
  readonly onFilter?: Msg | undefined;
  readonly onCreate?: Msg | undefined;
  readonly onToggleInspector?: Msg | undefined;
  readonly inspectorWhileModal?: boolean | undefined;
  readonly onEscape?: Msg | undefined;
}

/**
 * Single source of truth for collection keyboard shortcuts across Posts,
 * Connections, Media, Inbox, and all future collection screens:
 * - `J` / `ArrowDown` and `K` / `ArrowUp`: step active item
 * - `⇧J` / `⇧ArrowDown` and `⇧K` / `⇧ArrowUp`: extend contiguous selection
 * - `⌘A` / `Ctrl+A`: select all visible items
 * - `X`: toggle active item selection
 * - `O`: open details inspector
 * - `F`: open filter menu
 * - `C`: primary create action
 * - `⌘I`: toggle details inspector
 * - `Esc`: clear active selection (or close inspector when configured)
 */
export const collectionShortcuts = <Msg>(
  options: CollectionShortcutsOptions<Msg>,
): ReadonlyArray<HtmlKeyboard.Shortcut<Msg>> => {
  const rows: Array<HtmlKeyboard.Shortcut<Msg>> = [];
  const listEnabled = options.listEnabled !== false;

  if (listEnabled) {
    if (options.onExtendSelection !== undefined) {
      rows.push(
        { key: "J", shift: true, message: options.onExtendSelection(1) },
        { key: "K", shift: true, message: options.onExtendSelection(-1) },
        { key: "ArrowDown", shift: true, message: options.onExtendSelection(1) },
        { key: "ArrowUp", shift: true, message: options.onExtendSelection(-1) },
      );
    }
    if (options.onStep !== undefined) {
      rows.push(
        { key: "j", shift: false, message: options.onStep(1) },
        { key: "k", shift: false, message: options.onStep(-1) },
        { key: "ArrowDown", shift: false, message: options.onStep(1) },
        { key: "ArrowUp", shift: false, message: options.onStep(-1) },
      );
    }
    if (options.onSelectAll !== undefined) {
      rows.push({ key: "a", mod: true, message: options.onSelectAll });
    }
    if (options.onToggleSelect !== undefined) {
      rows.push({ key: "x", message: options.onToggleSelect });
    }
    if (options.onOpenDetails !== undefined) {
      rows.push({ key: "o", message: options.onOpenDetails });
    }
  }

  if (options.onFilter !== undefined) {
    rows.push({ key: "f", message: options.onFilter });
  }
  if (options.onCreate !== undefined) {
    rows.push({ key: "c", message: options.onCreate });
  }
  if (options.onToggleInspector !== undefined) {
    rows.push({
      key: "i",
      mod: true,
      whileTyping: true,
      ...(options.inspectorWhileModal === true ? { whileModal: true } : {}),
      message: options.onToggleInspector,
    });
  }
  if (options.onEscape !== undefined) {
    rows.push({ key: "Escape", message: options.onEscape });
  }

  return rows;
};

const BridgeProps = Schema.Struct({
  context: Schema.NullOr(SelectionContextSchema),
});

const BridgeMsg = UiSchema.TaggedEnum({
  SyncedContext: {},
  ReceivedAction: { seq: Schema.Finite, actionId: Schema.String },
});

const BridgeEvents = UiSchema.TaggedEnum({
  Triggered: { actionId: Schema.String },
});

/**
 * Tiny zero-DOM bridge component connecting any collection screen's active
 * selection to `SelectionActionsProvider` so `SelectionBar`'s `⌘ Actions` pill
 * and `⌘K` Command Palette surface contextual bulk actions automatically.
 */
export const SelectionActionsBridge = Html.component({
  name: "SelectionActionsBridge",
  restore: false,
  props: BridgeProps,
  model: Schema.Struct({ lastConsumedSeq: Schema.Finite }),
  message: BridgeMsg,
  events: BridgeEvents,
  reads: {
    selection: {
      provider: SelectionActionsProvider,
      optional: true,
      onChange: (value) =>
        value?.pendingAction !== null && value?.pendingAction !== undefined
          ? BridgeMsg.ReceivedAction({
              seq: value.pendingAction.seq,
              actionId: value.pendingAction.actionId,
            })
          : undefined,
    },
  },
}).make({
  init: () => ({ lastConsumedSeq: 0 }),
  update: {
    SyncedContext: ($) =>
      $.reads.selection === undefined
        ? $.model
        : $.send(
            SelectionActionsProvider,
            SelectionActionsMessage.SetContext({ context: $.props.context }),
          ),

    ReceivedAction: ($, { seq, actionId }) => {
      if (seq <= $.model.lastConsumedSeq) {
        return $.model;
      }
      return $.evolve({ lastConsumedSeq: seq })
        .send(SelectionActionsProvider, SelectionActionsMessage.ConsumeAction())
        .emit(BridgeEvents.Triggered({ actionId }));
    },
  },
  subscriptions: ({ props }) => {
    const sig =
      props.context === null
        ? "none"
        : `${props.context.section}:${props.context.count}:${props.context.actions.map((a) => `${a.id}=${a.label}`).join(",")}`;
    return [
      Subscription.make("sync-selection-context", sig, () =>
        Stream.make(BridgeMsg.SyncedContext()),
      ),
    ];
  },
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});
