import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import type { HtmlKeyboard } from "effect/ui/html";
import {
  initialModality,
  InputModality,
  ModalityState,
  onKeyboardNav,
  onPointerMove,
  onPointerPress,
} from "./modality";

export const ShortcutScope = Schema.Literals(["global", "list", "inspector", "popover", "modal"]);

export type ShortcutScope = typeof ShortcutScope.Type;

export const scopePriority: Readonly<Record<ShortcutScope, number>> = {
  global: 0,
  inspector: 2,
  list: 1,
  modal: 4,
  popover: 3,
};

export const ShortcutDescriptor = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  group: Schema.String,
  id: Schema.String,
  keys: Schema.Array(Schema.String),
  label: Schema.String,
  scope: ShortcutScope,
});

export type ShortcutDescriptor = typeof ShortcutDescriptor.Type;

export const KeyBindingSpec = Schema.Struct({
  alt: Schema.optional(Schema.Boolean),
  ctrl: Schema.optional(Schema.Boolean),
  id: Schema.String,
  keys: Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.String]),
  meta: Schema.optional(Schema.Boolean),
  mod: Schema.optional(Schema.Boolean),
  repeat: Schema.optional(Schema.Boolean),
  scope: ShortcutScope,
  shift: Schema.optional(Schema.Boolean),
  whileModal: Schema.optional(Schema.Boolean),
  whileTyping: Schema.optional(Schema.Boolean),
});

export type KeyBindingSpec = typeof KeyBindingSpec.Type;

export const ScopeReport = Schema.Struct({
  scope: ShortcutScope,
  shortcuts: Schema.Array(ShortcutDescriptor),
});

export type ScopeReport = typeof ScopeReport.Type;

/**
 * Resolves the highest-priority active scope from all mounted reporters.
 * Falls back to `"global"` when no child scope is active.
 */
export const resolveActiveScope = (reports: readonly ScopeReport[]): ShortcutScope => {
  let active: ShortcutScope = "global";

  for (const report of reports) {
    if (scopePriority[report.scope] > scopePriority[active]) {
      active = report.scope;
    }
  }

  return active;
};

/**
 * Returns true if a binding targeting `bindingScope` is allowed to execute
 * while `activeScope` is the topmost mounted scope.
 * Global bindings run unless a modal or popover owns focus (or the binding
 * explicitly declares `whileModal: true`).
 */
export const isScopeEligible = (
  bindingScope: ShortcutScope,
  activeScope: ShortcutScope,
  whileModal = false,
): boolean => {
  if (bindingScope === activeScope) {
    return true;
  }

  if (bindingScope === "global") {
    return whileModal || (activeScope !== "modal" && activeScope !== "popover");
  }

  return scopePriority[bindingScope] >= scopePriority[activeScope];
};

export const KeymapProviderProps = Schema.Struct({
  bindings: Schema.Array(KeyBindingSpec),
  timeoutMs: Schema.optional(Schema.Finite),
});

export type KeymapProviderProps = typeof KeymapProviderProps.Type;

export const KeymapProviderModel = Schema.Struct({
  modality: ModalityState,
});

export type KeymapProviderModel = typeof KeymapProviderModel.Type;

export const KeymapProviderMessage = UiSchema.TaggedEnum({
  MatchedBinding: { id: Schema.String, scope: ShortcutScope, whileModal: Schema.Boolean },
  MovedPointer: { x: Schema.Finite, y: Schema.Finite },
  PressedPointer: {},
});

export type KeymapProviderMessage = typeof KeymapProviderMessage.Type;

export const KeymapProviderEvents = UiSchema.TaggedEnum({
  Triggered: { id: Schema.String, scope: ShortcutScope },
});

export type KeymapProviderEvents = typeof KeymapProviderEvents.Type;

export const KeymapSharedValue = Schema.Struct({
  activeScope: ShortcutScope,
  modality: InputModality,
});

export type KeymapSharedValue = typeof KeymapSharedValue.Type;

/**
 * Converts schema-serializable `KeyBindingSpec` rows into a single table for
 * `HtmlSubscription.keySequences` (combining single keys and multi-key chords
 * in one document `keydown` listener per component instance).
 */
export const buildKeySequences = (
  bindings: readonly KeyBindingSpec[],
): ReadonlyArray<
  HtmlKeyboard.Sequence<KeymapProviderMessage> | HtmlKeyboard.Shortcut<KeymapProviderMessage>
> =>
  bindings.map((binding) => {
    const message = KeymapProviderMessage.MatchedBinding({
      id: binding.id,
      scope: binding.scope,
      whileModal: binding.whileModal === true,
    });

    const common = {
      ...(binding.alt !== undefined ? { alt: binding.alt } : {}),
      ...(binding.ctrl !== undefined ? { ctrl: binding.ctrl } : {}),
      ...(binding.meta !== undefined ? { meta: binding.meta } : {}),
      ...(binding.mod !== undefined ? { mod: binding.mod } : {}),
      ...(binding.repeat !== undefined ? { repeat: binding.repeat } : {}),
      ...(binding.shift !== undefined ? { shift: binding.shift } : {}),
      ...(binding.whileModal !== undefined ? { whileModal: binding.whileModal } : {}),
      ...(binding.whileTyping !== undefined ? { whileTyping: binding.whileTyping } : {}),
      message,
    };

    if (binding.keys.length === 1) {
      return {
        ...common,
        key: binding.keys[0],
      };
    }

    return {
      ...common,
      keys: binding.keys,
    };
  });

/**
 * Headless Effect UI keyboard-first owner:
 * - Owns the single document `HtmlSubscription.keySequences` listener.
 * - Tracks hierarchical scope priority via `shares.collects`.
 * - Tracks pointer-vs-keyboard modality (`>= 4px` threshold) for lists/palettes.
 * - Exposes collected localized shortcuts for `uiShortcutSheet` (`mod+/`).
 */
export const KeymapProvider = Html.component({
  events: KeymapProviderEvents,
  message: KeymapProviderMessage,
  model: KeymapProviderModel,
  name: "KeymapProvider",
  props: KeymapProviderProps,
  restore: false,
  shares: {
    collects: { schema: ScopeReport },
    schema: KeymapSharedValue,
    value: ({ collected, model }) => ({
      activeScope: resolveActiveScope(collected),
      modality: model.modality.modality,
    }),
  },
}).make({
  init: () => ({ modality: initialModality }),
  parts: (p, model) => {
    const activeScope = resolveActiveScope(p.collected);
    const collectedShortcuts = p.collected.flatMap((report) =>
      report.shortcuts.filter((shortcut) => shortcut.enabled !== false),
    );

    return {
      activeScope,
      collectedShortcuts,
      modality: model.modality,
      root: p.part("div", (builder) => {
        const base = builder
          .attr("data-keymap-scope", activeScope)
          .attr("data-modality", model.modality.modality);

        if (model.modality.modality !== "keyboard") {
          return base;
        }

        return base
          .on("pointermove", (event) =>
            KeymapProviderMessage.MovedPointer({ x: event.x, y: event.y }),
          )
          .on("pointerdown", () => KeymapProviderMessage.PressedPointer());
      }),
    };
  },
  subscriptions: ({ props }) =>
    props.bindings.length === 0
      ? []
      : [
          HtmlSubscription.keySequences(buildKeySequences(props.bindings), {
            preventDefault: true,
            timeout: `${props.timeoutMs ?? 750} millis`,
          }),
        ],
  update: {
    MatchedBinding: ($, { id, scope, whileModal }) => {
      const activeScope = resolveActiveScope($.collected);

      if (!isScopeEligible(scope, activeScope, whileModal)) {
        return $.model;
      }

      return $.evolve({ modality: onKeyboardNav }).emit(
        KeymapProviderEvents.Triggered({ id, scope }),
      );
    },
    MovedPointer: ($, { x, y }) =>
      $.evolve({ modality: (current) => onPointerMove(current, x, y) }),
    PressedPointer: ($) => $.evolve({ modality: () => onPointerPress() }),
  },
});
