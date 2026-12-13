import * as Schema from "effect/Schema";
import { UiSchema, type Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { Tooltip as KitTooltip, type TooltipSide } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { Button, type ButtonSize, type ButtonVariant } from "#ui/button";
import { Kbd } from "#ui/kbd";

export type TooltipParts = Component.Headless.Parts<typeof KitTooltip>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const TooltipPositioner = <Msg>(
  h: Html.H<Msg>,
  tooltip: TooltipParts,
  options: ClassOption = {},
) =>
  tooltip.positioner(
    h.div.class(
      cn(
        "pointer-events-none z-50 m-0 overflow-visible border-0 bg-transparent p-0 outline-none",
        options.class,
      ),
    ),
  );

/**
 * Elevated Peal tooltip pill matching the `0.5px` overlay border, compact
 * shortcut layout (`Close details ⌘ I`), and `@starting-style` entrance motion.
 */
export const TooltipPopup = <Msg>(
  h: Html.H<Msg>,
  tooltip: TooltipParts,
  options: ClassOption = {},
) =>
  tooltip.popup(
    h.div.class(
      cn(
        "flex origin-[var(--transform-origin)] items-center gap-2 rounded-control " +
          "border-[0.5px] border-overlay bg-surface-overlay px-2.5 py-1 text-xs " +
          "font-[450] whitespace-nowrap text-ink-secondary shadow-popover outline-none select-none " +
          "transition-[opacity,transform] duration-140 ease-[var(--peal-ease-out)] " +
          "starting:scale-[0.96] starting:opacity-0 " +
          "data-[side=bottom]:starting:-translate-y-0.5 data-[side=top]:starting:translate-y-0.5 " +
          "data-[side=right]:starting:-translate-x-0.5 data-[side=left]:starting:translate-x-0.5 " +
          "data-[closed]:scale-[0.96] data-[closed]:opacity-0 " +
          "data-[instant]:transition-none",
        options.class,
      ),
    ),
  );

/** Renders a tooltip label paired with optional keyboard shortcut keycaps. */
export const TooltipContent = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly keys?: ReadonlyArray<string> | undefined;
  },
) =>
  h.span.class("inline-flex items-center gap-2").children(
    h.span.children(options.label),
    options.keys !== undefined && options.keys.length > 0
      ? h.span
          .attr("aria-hidden", "true")
          .class("inline-flex items-center gap-0.5")
          .children(
            ...options.keys.map((key) =>
              Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children(key),
            ),
          )
      : undefined,
  );

const TooltipSideSchema = Schema.Literals(["top", "bottom", "left", "right"]);

const TooltipButtonProps = Schema.Struct({
  label: Schema.String,
  tooltipLabel: Schema.optionalKey(Schema.String),
  keys: Schema.optionalKey(Schema.Array(Schema.String)),
  side: Schema.optionalKey(TooltipSideSchema),
  sideOffset: Schema.optionalKey(Schema.Finite),
  variant: Schema.optionalKey(
    Schema.Literals([
      "default",
      "secondary",
      "outline",
      "ghost",
      "pill",
      "pill-active",
      "pill-ghost",
      "destructive",
      "link",
    ]),
  ),
  size: Schema.optionalKey(
    Schema.Literals([
      "default",
      "sm",
      "pill",
      "pill-compact",
      "lg",
      "icon",
      "icon-pill",
      "icon-sm",
      "icon-xs",
    ]),
  ),
  pressed: Schema.optionalKey(Schema.Boolean),
  expanded: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  class: Schema.optionalKey(Schema.String),
});

const TooltipButtonMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  Pressed: {},
});

const TooltipButtonEvents = UiSchema.TaggedEnum({
  Pressed: {},
});

/**
 * Self-contained icon/action button wrapped in an Effect UI Kit `Tooltip` so
 * hovering any toolbar or shell button re-renders only this leaf component.
 */
export const TooltipButton = Html.component({
  name: "TooltipButton",
  props: TooltipButtonProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: TooltipButtonMsg,
  events: TooltipButtonEvents,
  slots: ["icon"],
}).make({
  init: () => ({ open: false }),
  update: {
    SetOpen: ($, { open }) => ($.model.open === open ? $.model : $.evolve({ open })),
    Pressed: ($) => $.evolve({ open: false }).emit(TooltipButtonEvents.Pressed()),
  },
  view: (h, model) => {
    const side: TooltipSide = h.props.side ?? "bottom";
    const variant: ButtonVariant = h.props.variant ?? "pill-ghost";
    const size: ButtonSize = h.props.size ?? "icon-pill";
    return KitTooltip(h, {
      key: "btn-tooltip",
      props: {
        open: model.open,
        side,
        sideOffset: h.props.sideOffset ?? 6,
        delay: 350,
        disableHoverablePopup: true,
        ...(h.props.disabled === true ? { disabled: true } : {}),
      },
      onEmit: {
        RequestedOpen: () => TooltipButtonMsg.SetOpen({ open: true }),
        RequestedClose: () => TooltipButtonMsg.SetOpen({ open: false }),
      },
      view: (tooltip) =>
        h.span.class("inline-flex shrink-0").children(
          Button(h, {
            element: tooltip.trigger(h.button),
            variant,
            size,
            class: h.props.class,
            onPress: TooltipButtonMsg.Pressed(),
          })
            .attrs({
              "aria-label": h.props.label,
              "aria-pressed":
                h.props.pressed === undefined ? undefined : h.props.pressed ? "true" : "false",
              "aria-expanded":
                h.props.expanded === undefined ? undefined : h.props.expanded ? "true" : "false",
            })
            .children(h.slots.icon),
          TooltipPositioner(h, tooltip).children(
            TooltipPopup(h, tooltip).children(
              TooltipContent(h, {
                label: h.props.tooltipLabel ?? h.props.label,
                keys: h.props.keys,
              }),
            ),
          ),
        ),
    });
  },
});

const TooltipLinkProps = Schema.Struct({
  href: Schema.String,
  label: Schema.String,
  tooltipLabel: Schema.optionalKey(Schema.String),
  keys: Schema.optionalKey(Schema.Array(Schema.String)),
  side: Schema.optionalKey(TooltipSideSchema),
  sideOffset: Schema.optionalKey(Schema.Finite),
  current: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  class: Schema.optionalKey(Schema.String),
});

const TooltipLinkMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  PointerEntered: {},
  PointerLeft: {},
  Clicked: {},
});

const TooltipLinkEvents = UiSchema.TaggedEnum({
  PointerEntered: {},
  PointerLeft: {},
  Clicked: {},
});

/**
 * Self-contained icon link (`<a>`) wrapped in an Effect UI Kit `Tooltip` with
 * optional pointer hover/click events (used by the desktop rail).
 */
export const TooltipLink = Html.component({
  name: "TooltipLink",
  props: TooltipLinkProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: TooltipLinkMsg,
  events: TooltipLinkEvents,
  slots: ["icon"],
}).make({
  init: () => ({ open: false }),
  update: {
    SetOpen: ($, { open }) => ($.model.open === open ? $.model : $.evolve({ open })),
    PointerEntered: ($) => $.emit(TooltipLinkEvents.PointerEntered()),
    PointerLeft: ($) => $.emit(TooltipLinkEvents.PointerLeft()),
    Clicked: ($) => $.evolve({ open: false }).emit(TooltipLinkEvents.Clicked()),
  },
  view: (h, model) => {
    const side: TooltipSide = h.props.side ?? "right";
    return KitTooltip(h, {
      key: "link-tooltip",
      props: {
        open: model.open,
        side,
        sideOffset: h.props.sideOffset ?? 8,
        delay: 350,
        disableHoverablePopup: true,
        ...(h.props.disabled === true ? { disabled: true } : {}),
      },
      onEmit: {
        RequestedOpen: () => TooltipLinkMsg.SetOpen({ open: true }),
        RequestedClose: () => TooltipLinkMsg.SetOpen({ open: false }),
      },
      view: (tooltip) =>
        h.span.class("inline-flex shrink-0").children(
          tooltip
            .trigger(
              h.a
                .attrs({
                  href: h.props.href,
                  "aria-label": h.props.label,
                  "aria-current": h.props.current === true ? "page" : undefined,
                })
                .class(h.props.class)
                .on("pointerenter", TooltipLinkMsg.PointerEntered())
                .on("pointerleave", TooltipLinkMsg.PointerLeft())
                .on("click", TooltipLinkMsg.Clicked()),
            )
            .children(h.slots.icon),
          TooltipPositioner(h, tooltip).children(
            TooltipPopup(h, tooltip).children(
              TooltipContent(h, {
                label: h.props.tooltipLabel ?? h.props.label,
                keys: h.props.keys,
              }),
            ),
          ),
        ),
    });
  },
});
