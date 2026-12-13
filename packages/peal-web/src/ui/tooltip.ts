import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Subscription, UiSchema, type Component, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Tooltip, TooltipProvider, type TooltipSide } from "effect/ui/kit";
import { cn } from "#lib/cn";
import {
  Button,
  ButtonSizeSchema,
  ButtonVariantSchema,
  type ButtonSize,
  type ButtonVariant,
} from "#ui/button";
import { Kbd } from "#ui/kbd";
import { overlayPositionerClass } from "#ui/surface";

export { Tooltip, TooltipProvider };
export type { TooltipSide };

export type TooltipParts = Component.Headless.Parts<typeof Tooltip>;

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
        overlayPositionerClass,
        "pointer-events-none transition-[display,overlay] transition-discrete duration-[var(--peal-duration-fast)] " +
          "has-[[data-instant]]:transition-none",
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
        "rounded-control flex origin-[var(--transform-origin)] items-center gap-2 " +
          "border-overlay bg-surface-overlay border-[0.5px] px-2.5 py-1 text-xs " +
          "text-ink-secondary shadow-popover font-[450] whitespace-nowrap outline-none select-none " +
          "transition-[opacity,translate,scale] duration-[var(--peal-duration-normal)] ease-[var(--peal-ease-out)] " +
          "starting:scale-[0.96] starting:opacity-0 " +
          "data-[side=bottom]:starting:-translate-y-0.5 data-[side=top]:starting:translate-y-0.5 " +
          "data-[side=left]:starting:translate-x-0.5 data-[side=right]:starting:-translate-x-0.5 " +
          "data-[closed]:scale-[0.96] data-[closed]:opacity-0 data-[closed]:duration-[var(--peal-duration-fast)] " +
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
    options.keys !== undefined &&
      options.keys.length > 0 &&
      h.span
        .attr("aria-hidden", "true")
        .class("inline-flex items-center gap-0.5")
        .children(
          ...options.keys.map((key) =>
            Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children(key),
          ),
        ),
  );

/**
 * Clears local tooltip `open` state whenever a tooltip is externally suppressed
 * (e.g. disabled, parent popover opened, or host container turned inert) so
 * lifting suppression later never resurrects a stale open tooltip.
 */
export const resetSuppressedTooltipSub = <Msg>(
  open: boolean,
  suppressed: boolean,
  closeMsg: Msg,
) =>
  open && suppressed ? [Subscription.make("reset-suppressed-tooltip", Stream.make(closeMsg))] : [];

/**
 * Shared Tooltip wrapper for Popover triggers (such as Filter and Display header
 * buttons): renders `Tooltip` OUTSIDE the caller's `Popover` so independent
 * hover re-renders never re-invoke `popover.trigger(...)` with a stale
 * trigger-counter closure (which would drift the trigger's auto-generated ID
 * and detach anchor positioning on first click).
 */
export const PopoverTriggerTooltip = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly popoverOpen: boolean;
    readonly label: string;
    readonly keys?: ReadonlyArray<string> | undefined;
    readonly side?: TooltipSide | undefined;
    readonly sideOffset?: number | undefined;
    readonly onTipOpenChange: (open: boolean) => Msg;
    readonly renderPopover: (tooltip: TooltipParts) => View.Content<Msg, R>;
  },
) =>
  Tooltip(h, {
    key: options.key,
    props: {
      open: options.open && !options.popoverOpen,
      disabled: options.popoverOpen,
      side: options.side ?? "bottom",
      sideOffset: options.sideOffset ?? 6,
      delay: 350,
      disableHoverablePopup: true,
    },
    onEmit: {
      RequestedOpen: () => options.onTipOpenChange(true),
      RequestedClose: () => options.onTipOpenChange(false),
    },
    view: (tooltip) =>
      h.span.class("inline-flex").children(
        options.renderPopover(tooltip),
        TooltipPositioner(h, tooltip).children(
          TooltipPopup(h, tooltip).children(
            TooltipContent(h, {
              label: options.label,
              keys: options.keys,
            }),
          ),
        ),
      ),
  });

const TooltipSideSchema = Schema.Literals(["top", "bottom", "left", "right"]);

const ariaBool = (value: boolean | undefined): "true" | "false" | undefined => {
  if (value === undefined) return undefined;
  return value ? "true" : "false";
};

const TooltipButtonProps = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  label: Schema.String,
  tooltipLabel: Schema.optionalKey(Schema.String),
  keys: Schema.optionalKey(Schema.Array(Schema.String)),
  side: Schema.optionalKey(TooltipSideSchema),
  sideOffset: Schema.optionalKey(Schema.Finite),
  variant: Schema.optionalKey(ButtonVariantSchema),
  size: Schema.optionalKey(ButtonSizeSchema),
  pressed: Schema.optionalKey(Schema.Boolean),
  expanded: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  tooltipDisabled: Schema.optionalKey(Schema.Boolean),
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
  restore: false,
  props: TooltipButtonProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: TooltipButtonMsg,
  events: TooltipButtonEvents,
  slots: ["icon"],
}).make({
  init: () => ({ open: false }),
  update: {
    SetOpen: ($, { open }) => ($.model.open === open ? $.model : $.evolve({ open })),

    Pressed: ($) =>
      $.props.disabled === true
        ? $.model
        : $.evolve({ open: false }).emit(TooltipButtonEvents.Pressed()),
  },
  subscriptions: ({ model, props }) =>
    resetSuppressedTooltipSub(
      model.open,
      props.disabled === true || props.tooltipDisabled === true,
      TooltipButtonMsg.SetOpen({ open: false }),
    ),
  view: (h, model) => {
    const side: TooltipSide = h.props.side ?? "bottom";
    const variant: ButtonVariant = h.props.variant ?? "pill-ghost";
    const size: ButtonSize = h.props.size ?? "icon-pill";
    const buttonDisabled = h.props.disabled === true;
    const tipDisabled = buttonDisabled || h.props.tooltipDisabled === true;
    return Tooltip(h, {
      key: "btn-tooltip",
      props: {
        open: model.open && !tipDisabled,
        side,
        sideOffset: h.props.sideOffset ?? 6,
        delay: 350,
        disableHoverablePopup: true,
        ...(tipDisabled ? { disabled: true } : {}),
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
            ...(buttonDisabled ? { props: { disabled: true } } : {}),
            onPress: TooltipButtonMsg.Pressed(),
          })
            .attrs({
              id: h.props.id,
              "aria-label": h.props.label,
              "aria-pressed": ariaBool(h.props.pressed),
              "aria-expanded": ariaBool(h.props.expanded),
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
  tooltipDisabled: Schema.optionalKey(Schema.Boolean),
  trackPointer: Schema.optionalKey(Schema.Boolean),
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
 * optional non-touch pointer hover/click events (used by the desktop rail).
 */
export const TooltipLink = Html.component({
  name: "TooltipLink",
  restore: false,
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
  subscriptions: ({ model, props }) =>
    resetSuppressedTooltipSub(
      model.open,
      props.tooltipDisabled === true,
      TooltipLinkMsg.SetOpen({ open: false }),
    ),
  view: (h, model) => {
    const side: TooltipSide = h.props.side ?? "right";
    const tipDisabled = h.props.tooltipDisabled === true;
    return Tooltip(h, {
      key: "link-tooltip",
      props: {
        open: model.open && !tipDisabled,
        side,
        sideOffset: h.props.sideOffset ?? 8,
        delay: 350,
        disableHoverablePopup: true,
        ...(tipDisabled ? { disabled: true } : {}),
      },
      onEmit: {
        RequestedOpen: () => TooltipLinkMsg.SetOpen({ open: true }),
        RequestedClose: () => TooltipLinkMsg.SetOpen({ open: false }),
      },
      view: (tooltip) => {
        const baseLink = h.a
          .attrs({
            href: h.props.href,
            "aria-label": h.props.label,
            "aria-current": h.props.current === true ? "page" : undefined,
          })
          .class(h.props.class)
          .on("click", TooltipLinkMsg.Clicked());
        const trackedLink =
          h.props.trackPointer === true
            ? baseLink
                .on("pointerenter", (event) =>
                  event.pointerType === "touch" ||
                  (typeof globalThis.document !== "undefined" &&
                    globalThis.document.documentElement.hasAttribute("data-resizing"))
                    ? undefined
                    : TooltipLinkMsg.PointerEntered(),
                )
                .on("pointerleave", (event) =>
                  event.pointerType === "touch" ? undefined : TooltipLinkMsg.PointerLeft(),
                )
            : baseLink;
        return h.span.class("inline-flex shrink-0").children(
          tooltip.trigger(trackedLink).children(h.slots.icon),
          TooltipPositioner(h, tooltip).children(
            TooltipPopup(h, tooltip).children(
              TooltipContent(h, {
                label: h.props.tooltipLabel ?? h.props.label,
                keys: h.props.keys,
              }),
            ),
          ),
        );
      },
    });
  },
});
