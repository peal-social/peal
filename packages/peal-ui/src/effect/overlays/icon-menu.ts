import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { uiIconMenu } from "../overlays";

const IconMenuMessage = UiSchema.TaggedEnum({
  ClosedMenu: {},
  ClosedTooltip: {},
  OpenedMenu: {},
  OpenedTooltip: {},
  Picked: { value: Schema.String },
});

/** `Selected`: a row of the menu was chosen, by its value. */
export const IconMenuEvents = UiSchema.TaggedEnum({
  Selected: { value: Schema.String },
});

export const IconMenuProps = Schema.Struct({
  /** The tooltip's text and the trigger's accessible name. */
  label: Schema.String,
  /** The menu's rows: text only, keys at their end. */
  items: Schema.Array(
    Schema.Struct({
      value: Schema.String,
      label: Schema.String,
      shortcut: Schema.String.pipe(Schema.Array, Schema.optional),
      separatorBefore: Schema.optional(Schema.Boolean),
    }),
  ),
  side: Schema.optional(Schema.Literals(["bottom", "left", "right", "top"])),
  align: Schema.optional(Schema.Literals(["center", "end", "start"])),
});

/**
 * A `⋯` menu behind a `28×28` icon button with a tooltip (`uiIconMenu`,
 * DESIGN.md, Detail pages) that keeps both open states itself, for a menu
 * whose rows only send their value (`Selected`), such as the contextual
 * sidebar's header menu. The parent fills the `icon` slot.
 */
export const IconMenu = Html.component({
  events: IconMenuEvents,
  message: IconMenuMessage,
  model: Schema.Struct({ menu: Schema.Boolean, tooltip: Schema.Boolean }),
  name: "PealIconMenu",
  props: IconMenuProps,
  restore: false,
  slots: ["icon"],
}).make({
  init: () => ({ menu: false, tooltip: false }),
  update: {
    ClosedMenu: ($) => $.evolve({ menu: false }),
    ClosedTooltip: ($) => $.evolve({ tooltip: false }),
    // Opening the menu closes the tooltip, so it doesn't come back over the
    // trigger when the menu closes.
    OpenedMenu: ($) => $.set({ menu: true, tooltip: false }),
    OpenedTooltip: ($) => $.evolve({ tooltip: true }),
    Picked: ($, { value }) => $.evolve({ menu: false }).emit(IconMenuEvents.Selected({ value })),
  },
  view: (h, model) => {
    const props = h.props;

    return uiIconMenu(h, {
      icon: h.slots.icon,
      items: props.items.map((item) => ({
        label: item.label,
        value: item.value,
        ...(item.shortcut !== undefined ? { shortcut: item.shortcut } : {}),
        ...(item.separatorBefore === true ? { separatorBefore: true } : {}),
      })),
      key: "menu",
      label: props.label,
      onClose: () => IconMenuMessage.ClosedMenu(),
      onOpen: () => IconMenuMessage.OpenedMenu(),
      onSelect: (value) => IconMenuMessage.Picked({ value }),
      onTooltipClose: () => IconMenuMessage.ClosedTooltip(),
      onTooltipOpen: () => IconMenuMessage.OpenedTooltip(),
      open: model.menu,
      tooltipOpen: model.tooltip,
      ...(props.side !== undefined ? { side: props.side } : {}),
      ...(props.align !== undefined ? { align: props.align } : {}),
    });
  },
});
