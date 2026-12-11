import { Schema } from "effect";
import { ListNavigation } from "effect/ui/kit";

export const ListSelectionState = Schema.Struct({
  activeKey: Schema.NullOr(Schema.String),
  anchorKey: Schema.NullOr(Schema.String),
  selectedKeys: Schema.Array(Schema.String),
});

export type ListSelectionState = typeof ListSelectionState.Type;

export const initialListSelection: ListSelectionState = {
  activeKey: null,
  anchorKey: null,
  selectedKeys: [],
};

const rangeBetween = (
  keys: readonly string[],
  fromKey: string,
  toKey: string,
): readonly string[] => {
  const start = keys.indexOf(fromKey);
  const end = keys.indexOf(toKey);

  if (start === -1 || end === -1) {
    return [];
  }

  const low = Math.min(start, end);
  const high = Math.max(start, end);

  return keys.slice(low, high + 1);
};

/**
 * Drops stale keys after filtering/pagination while keeping `activeKey`
 * anchored to the nearest surviving neighbor when the active row is removed.
 */
export const reconcileKeys = (
  state: ListSelectionState,
  visibleKeys: readonly string[],
): ListSelectionState => {
  const visible = new Set(visibleKeys);
  const selectedKeys = state.selectedKeys.filter((key) => visible.has(key));
  const activeKey =
    state.activeKey !== null && visible.has(state.activeKey)
      ? state.activeKey
      : (visibleKeys[0] ?? null);
  const anchorKey =
    state.anchorKey !== null && visible.has(state.anchorKey) ? state.anchorKey : activeKey;

  return { activeKey, anchorKey, selectedKeys };
};

/**
 * Hides `hiddenKeys` from the list (a group folded under its header): they
 * leave the selection and stop being the range's anchor, and when the active
 * row is among them the cursor moves to the next row still shown in
 * `orderedKeys` (the list's order before hiding), or the one before it, or
 * none. Showing them again selects nothing.
 */
export const hideKeys = (
  state: ListSelectionState,
  orderedKeys: readonly string[],
  hiddenKeys: readonly string[],
): ListSelectionState => {
  const hidden = new Set(hiddenKeys);
  const shown = (key: string | undefined): key is string => key !== undefined && !hidden.has(key);
  const at = state.activeKey === null ? -1 : orderedKeys.indexOf(state.activeKey);
  const activeKey =
    state.activeKey === null || !hidden.has(state.activeKey)
      ? state.activeKey
      : (orderedKeys.slice(at + 1).find(shown) ??
        orderedKeys.slice(0, Math.max(0, at)).findLast(shown) ??
        null);

  return {
    activeKey,
    anchorKey: state.anchorKey !== null && hidden.has(state.anchorKey) ? null : state.anchorKey,
    selectedKeys: state.selectedKeys.filter((key) => !hidden.has(key)),
  };
};

/** Steps the active cursor via `effect/ui/kit` `ListNavigation.step`. */
export const moveCursor = (
  state: ListSelectionState,
  visibleKeys: readonly string[],
  direction: "end" | "home" | "next" | "previous",
  loop: ListNavigation.Loop = "none",
): ListSelectionState => {
  if (visibleKeys.length === 0) {
    return initialListSelection;
  }

  const currentIndex = state.activeKey === null ? -1 : visibleKeys.indexOf(state.activeKey);

  const key =
    direction === "next"
      ? "ArrowDown"
      : direction === "previous"
        ? "ArrowUp"
        : direction === "home"
          ? "Home"
          : "End";

  const nextIndex = ListNavigation.target(key, {
    at: currentIndex,
    last: visibleKeys.length - 1,
    loop,
    orientation: "vertical",
  });

  const resolvedIndex =
    nextIndex === undefined || nextIndex < 0 ? Math.max(0, currentIndex) : nextIndex;
  const nextKey = visibleKeys[resolvedIndex] ?? visibleKeys[0] ?? null;

  return {
    ...state,
    activeKey: nextKey,
  };
};

/** Toggles selection on the active row (`x`) or an explicit key. */
export const toggleSelected = (
  state: ListSelectionState,
  visibleKeys: readonly string[],
  targetKey?: string,
): ListSelectionState => {
  const key = targetKey ?? state.activeKey ?? visibleKeys[0] ?? null;

  if (key === null || !visibleKeys.includes(key)) {
    return state;
  }

  const exists = state.selectedKeys.includes(key);
  const selectedKeys = exists
    ? state.selectedKeys.filter((item) => item !== key)
    : [...state.selectedKeys, key];

  return {
    activeKey: key,
    anchorKey: key,
    selectedKeys,
  };
};

/** Extends contiguous range selection (`Shift+j` / `Shift+k`). */
export const extendSelection = (
  state: ListSelectionState,
  visibleKeys: readonly string[],
  direction: "next" | "previous",
): ListSelectionState => {
  if (visibleKeys.length === 0) {
    return initialListSelection;
  }

  const anchor =
    state.anchorKey !== null && visibleKeys.includes(state.anchorKey)
      ? state.anchorKey
      : state.activeKey !== null && visibleKeys.includes(state.activeKey)
        ? state.activeKey
        : (visibleKeys[0] ?? null);
  const moved = moveCursor(state, visibleKeys, direction, "none");
  const target = moved.activeKey;

  if (anchor === null || target === null) {
    return moved;
  }

  return {
    activeKey: target,
    anchorKey: anchor,
    selectedKeys: [...rangeBetween(visibleKeys, anchor, target)],
  };
};

/** Handles pointer click with optional Shift range or Meta/Ctrl toggle. */
export const pointerSelect = (
  state: ListSelectionState,
  visibleKeys: readonly string[],
  key: string,
  modifiers: { readonly shift?: boolean; readonly toggle?: boolean } = {},
): ListSelectionState => {
  if (!visibleKeys.includes(key)) {
    return state;
  }

  if (modifiers.shift === true) {
    const anchor =
      state.anchorKey !== null && visibleKeys.includes(state.anchorKey)
        ? state.anchorKey
        : state.activeKey !== null && visibleKeys.includes(state.activeKey)
          ? state.activeKey
          : key;

    return {
      activeKey: key,
      anchorKey: anchor,
      selectedKeys: [...rangeBetween(visibleKeys, anchor, key)],
    };
  }

  if (modifiers.toggle === true) {
    return toggleSelected(state, visibleKeys, key);
  }

  return {
    ...state,
    activeKey: key,
    anchorKey: key,
  };
};

/** Selects every visible row (`mod+a`). */
export const selectAll = (
  state: ListSelectionState,
  visibleKeys: readonly string[],
): ListSelectionState => ({
  activeKey:
    state.activeKey !== null && visibleKeys.includes(state.activeKey)
      ? state.activeKey
      : (visibleKeys[0] ?? null),
  anchorKey:
    state.anchorKey !== null && visibleKeys.includes(state.anchorKey)
      ? state.anchorKey
      : (visibleKeys[0] ?? null),
  selectedKeys: [...visibleKeys],
});

/** Clears multi-selection (`Escape` layer 2) and range anchor while preserving the active cursor. */
export const clearSelection = (state: ListSelectionState): ListSelectionState => ({
  ...state,
  anchorKey: null,
  selectedKeys: [],
});
