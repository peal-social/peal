import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { uiIconPopover } from "../overlays";

const IconPopoverMessage = UiSchema.TaggedEnum({
  ClosedTooltip: {},
  OpenedTooltip: {},
  RequestedClose: {},
  RequestedOpen: {},
});

/** The popover asks to open (its trigger was pressed) or to close (Escape, a press outside). */
export const IconPopoverEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  RequestedOpen: {},
});

export const IconPopoverProps = Schema.Struct({
  /** The tooltip's text and the trigger's accessible name. */
  label: Schema.String,
  /** Whether the popover is open: the parent's state. */
  open: Schema.Boolean,
  align: Schema.optional(Schema.Literals(["center", "end", "start"])),
  /** The popup's class, such as its width and padding. */
  className: Schema.optional(Schema.String),
  /** A `6px` `--brand` dot at the trigger's corner: the filter or display differs from the default. */
  marked: Schema.optional(Schema.Boolean),
  /** Localized description announced to screen readers when `marked` is true. */
  markedLabel: Schema.optional(Schema.String),
});

/**
 * A view bar's popover behind a `28×28` icon button with a tooltip
 * (`uiIconPopover`, DESIGN.md, Header & view bars). It keeps the tooltip's
 * open state itself; the popover's is the parent's (`open`), which hears
 * `RequestedOpen` and `RequestedClose`. The parent fills the `icon` and the
 * `content` slots.
 */
export const IconPopover = Html.component({
  events: IconPopoverEvents,
  message: IconPopoverMessage,
  model: Schema.Boolean,
  name: "PealIconPopover",
  props: IconPopoverProps,
  restore: false,
  slots: ["icon", "content"],
}).make({
  init: () => false,
  update: {
    ClosedTooltip: ($) => $.set(false),
    OpenedTooltip: ($) => $.set(true),
    RequestedClose: ($) => $.emit(IconPopoverEvents.RequestedClose()),
    // Opening the popover closes the tooltip, so it doesn't come back over
    // the trigger when the popover closes.
    RequestedOpen: ($) => $.set(false).emit(IconPopoverEvents.RequestedOpen()),
  },
  view: (h, tooltipOpen) => {
    const props = h.props;

    return uiIconPopover(h, {
      content: h.slots.content,
      icon: h.slots.icon,
      key: "popover",
      label: props.label,
      onClose: () => IconPopoverMessage.RequestedClose(),
      onOpen: () => IconPopoverMessage.RequestedOpen(),
      onTooltipClose: () => IconPopoverMessage.ClosedTooltip(),
      onTooltipOpen: () => IconPopoverMessage.OpenedTooltip(),
      open: props.open,
      tooltipOpen,
      ...(props.align !== undefined ? { align: props.align } : {}),
      ...(props.className !== undefined ? { className: props.className } : {}),
      ...(props.marked !== undefined ? { marked: props.marked } : {}),
      ...(props.markedLabel !== undefined ? { markedLabel: props.markedLabel } : {}),
    });
  },
});
