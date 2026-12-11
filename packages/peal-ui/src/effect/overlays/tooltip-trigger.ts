import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { uiTooltip } from "../overlays";

const TooltipTriggerMessage = UiSchema.TaggedEnum({
  Pressed: {},
  RequestedClose: {},
  RequestedOpen: {},
});

/** `Pressed`: the trigger was clicked or activated from the keyboard. */
export const TooltipTriggerEvents = UiSchema.TaggedEnum({
  Pressed: {},
});

export const TooltipTriggerProps = Schema.Struct({
  /** The tooltip's text, and the trigger's accessible name unless `ariaLabel` gives one. */
  label: Schema.String,
  /**
   * The trigger's accessible name when it shows text of its own that
   * differs from the label (a button reading "Agent" whose tooltip reads
   * "Open the agent").
   */
  ariaLabel: Schema.optional(Schema.String),
  /**
   * Keys shown as keycaps after the label, such as `["⌘", "K"]`; a chord or
   * one key is also the trigger's `aria-keyshortcuts`.
   */
  shortcut: Schema.String.pipe(Schema.Array, Schema.optional),
  side: Schema.optional(Schema.Literals(["bottom", "left", "right", "top"])),
  /** Draws the trigger as a link to `href` instead of a button. */
  href: Schema.optional(Schema.String),
  className: Schema.optional(Schema.String),
  /** The class of the span around the trigger, `inline-flex` when left out. */
  wrapperClassName: Schema.optional(Schema.String),
  /** The trigger's `data-slot`. */
  slot: Schema.optional(Schema.String),
  /** A link to the current page: `aria-current="page"` (or `currentToken`'s value). */
  current: Schema.optional(Schema.Boolean),
  /**
   * What `aria-current` says when `current`: `page` by default; `true` for
   * an item that marks the context open rather than the page, as the rail's.
   */
  currentToken: Schema.optional(Schema.Literals(["page", "true"])),
  /** The trigger's `data-active`, for a navigation row. */
  active: Schema.optional(Schema.Boolean),
  /** The trigger's `data-highlighted`, for a navigation row drawn as under the pointer. */
  highlighted: Schema.optional(Schema.Boolean),
});

/**
 * An icon button or link with a `uiTooltip` that keeps its own open state,
 * for the places a native `title` used to label an icon (DESIGN.md,
 * Tooltips). The parent fills the `content` slot (the icon) and hears
 * `Pressed`; links navigate through the router as usual.
 */
export const TooltipTrigger = Html.component({
  events: TooltipTriggerEvents,
  message: TooltipTriggerMessage,
  model: Schema.Boolean,
  name: "PealTooltipTrigger",
  props: TooltipTriggerProps,
  restore: false,
  slots: ["content"],
}).make({
  init: () => false,
  update: {
    Pressed: ($) => $.emit(TooltipTriggerEvents.Pressed()),
    RequestedClose: ($) => $.set(false),
    RequestedOpen: ($) => $.set(true),
  },
  view: (h, open) => {
    const props = h.props;

    return uiTooltip(h, {
      key: "tooltip",
      label: props.label,
      onClose: () => TooltipTriggerMessage.RequestedClose(),
      onOpen: () => TooltipTriggerMessage.RequestedOpen(),
      onPress: () => TooltipTriggerMessage.Pressed(),
      open,
      trigger: h.slots.content,
      ...(props.shortcut !== undefined ? { shortcut: props.shortcut } : {}),
      ...(props.ariaLabel !== undefined ? { triggerAriaLabel: props.ariaLabel } : {}),
      ...(props.side !== undefined ? { side: props.side } : {}),
      ...(props.href !== undefined ? { href: props.href } : {}),
      ...(props.className !== undefined ? { triggerClassName: props.className } : {}),
      ...(props.slot !== undefined ? { triggerSlot: props.slot } : {}),
      ...(props.wrapperClassName !== undefined ? { wrapperClassName: props.wrapperClassName } : {}),
      triggerAttrs: {
        ...(props.current === true ? { "aria-current": props.currentToken ?? "page" } : {}),
        ...(props.active !== undefined ? { "data-active": props.active ? "true" : "false" } : {}),
        ...(props.highlighted === true ? { "data-highlighted": "true" } : {}),
      },
    });
  },
});
