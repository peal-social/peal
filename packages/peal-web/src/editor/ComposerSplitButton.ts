import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ChevronDown } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Menu, MenuItem, MenuPopup, MenuPositioner } from "#ui/menu";

export const SplitActionItemSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  shortcut: Schema.optionalKey(Schema.String),
});
export type SplitActionItem = typeof SplitActionItemSchema.Type;

const ComposerSplitButtonProps = Schema.Struct({
  primaryLabel: Schema.String,
  loading: Schema.Boolean,
  disabled: Schema.optionalKey(Schema.Boolean),
  items: Schema.Array(SplitActionItemSchema),
});

const ComposerSplitButtonModel = Schema.Struct({
  menuOpen: Schema.Boolean,
});

const ComposerSplitButtonMsg = UiSchema.TaggedEnum({
  PressedPrimary: {},
  SetMenuOpen: { open: Schema.Boolean },
  PickedItem: { id: Schema.String },
});

const ComposerSplitButtonEvents = UiSchema.TaggedEnum({
  PressedPrimary: {},
  PickedItem: { id: Schema.String },
});

/**
 * Reusable `26px` rounded-full brand split action CTA shared by composer modals.
 * Primary pill fires immediately; attached right chevron opens secondary creation
 * modes via Effect UI Kit's accessible `Menu`.
 */
export const ComposerSplitButton = Html.component({
  name: "ComposerSplitButton",
  restore: false,
  props: ComposerSplitButtonProps,
  model: ComposerSplitButtonModel,
  message: ComposerSplitButtonMsg,
  events: ComposerSplitButtonEvents,
}).make({
  init: () => ({ menuOpen: false }),
  update: {
    PressedPrimary: ($) =>
      $.props.disabled === true || $.props.loading
        ? $.model
        : $.emit(ComposerSplitButtonEvents.PressedPrimary()),

    SetMenuOpen: ($, { open }) => $.evolve({ menuOpen: open }),

    PickedItem: ($, { id }) =>
      $.evolve({ menuOpen: false }).emit(ComposerSplitButtonEvents.PickedItem({ id })),
  },
  view: (h, model) => {
    const disabled = h.props.disabled === true || h.props.loading;

    return h.div
      .class(
        "inline-flex h-[26px] items-center rounded-full bg-brand text-brand-foreground shadow-xs",
      )
      .children(
        h.button
          .attrs({
            type: "button",
            disabled: disabled ? "" : undefined,
            "data-loading": h.props.loading ? "" : undefined,
            "aria-busy": h.props.loading ? "true" : undefined,
          })
          .class(
            cn(
              "inline-flex h-full cursor-pointer items-center gap-1.5 rounded-l-full px-3 " +
                "text-[12px] leading-none font-medium whitespace-nowrap transition-colors duration-120 " +
                "hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50",
              h.props.items.length === 0 && "rounded-full",
            ),
          )
          .on("click", ComposerSplitButtonMsg.PressedPrimary())
          .children(h.props.primaryLabel),

        h.props.items.length > 0 &&
          h.span.attr("aria-hidden", "true").class("h-3.5 w-px bg-brand-foreground/25"),

        h.props.items.length > 0 &&
          Menu(h, {
            key: "composer-split-menu",
            props: {
              open: model.menuOpen,
              side: "bottom",
              align: "end",
              sideOffset: 6,
              items: h.props.items.map((item) => ({ value: item.id, label: item.label })),
            },
            onEmit: {
              RequestedOpen: () => ComposerSplitButtonMsg.SetMenuOpen({ open: true }),
              RequestedClose: () => ComposerSplitButtonMsg.SetMenuOpen({ open: false }),
              Highlighted: () => undefined,
              RequestedQuery: () => undefined,
              Picked: ({ value }) => ComposerSplitButtonMsg.PickedItem({ id: value }),
              Settled: () => undefined,
            },
            view: (menu) =>
              h.div.class("inline-flex h-full").children(
                menu
                  .trigger({
                    element: h.button
                      .attrs({
                        type: "button",
                        "aria-label": t("composer.moreCreateOptions"),
                        disabled: disabled ? "" : undefined,
                      })
                      .class(
                        "inline-flex h-full w-6 cursor-pointer items-center justify-center " +
                          "rounded-r-full transition-colors duration-120 hover:bg-brand-hover " +
                          "disabled:cursor-not-allowed disabled:opacity-50",
                      ),
                  })
                  .children(icon(h, ChevronDown, { class: "size-3" })),
                menu.mounted &&
                  MenuPositioner(h, menu).children(
                    MenuPopup(h, menu, { class: "min-w-[180px]" }).children(
                      ...h.props.items.map((item) =>
                        MenuItem(h, menu, { value: item.id }).children(
                          h.span.class("flex-1 text-[12.5px]").children(item.label),
                          item.shortcut !== undefined &&
                            h.span
                              .class("font-mono text-[11px] text-ink-tertiary")
                              .children(item.shortcut),
                        ),
                      ),
                    ),
                  ),
              ),
          }),
      );
  },
});
