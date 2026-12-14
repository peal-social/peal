import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Check, CircleDashed, Clock, Folder, Globe, Plus, Radio, Send, Tag } from "lucide";
import { Platform } from "peal-domain-social-accounts/Platform";
import { ChannelMark, PlatformLogo } from "#lib/brand-logos";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Kbd } from "#ui/kbd";
import { Popover, PopoverPopup, PopoverPortal, PopoverPositioner } from "#ui/popover";

export const PillPickerOptionSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  sublabel: Schema.optionalKey(Schema.String),
  color: Schema.optionalKey(Schema.String),
  platform: Schema.optionalKey(Schema.NullOr(Platform)),
});
export type PillPickerOption = typeof PillPickerOptionSchema.Type;

const PillPickerModeSchema = Schema.Literals(["multi", "single", "tags"]);
const PillPickerIconSchema = Schema.Literals([
  "platforms",
  "site",
  "delivery",
  "tags",
  "categories",
]);

const ComposerPillPickerProps = Schema.Struct({
  open: Schema.Boolean,
  mode: PillPickerModeSchema,
  iconKind: PillPickerIconSchema,
  label: Schema.String,
  triggerLabel: Schema.String,
  searchPlaceholder: Schema.String,
  emptyLabel: Schema.optionalKey(Schema.String),
  hint: Schema.optionalKey(Schema.String),
  shortcutHint: Schema.optionalKey(Schema.String),
  options: Schema.Array(PillPickerOptionSchema),
  selectedIds: Schema.Array(Schema.String),
  invalidIds: Schema.optionalKey(Schema.Array(Schema.String)),
  maxSelected: Schema.optionalKey(Schema.Int),
  disabled: Schema.optionalKey(Schema.Boolean),
  invalid: Schema.optionalKey(Schema.Boolean),
  describedBy: Schema.optionalKey(Schema.String),
});

const ComposerPillPickerModel = Schema.Struct({
  query: Schema.String,
  highlightedIndex: Schema.Int,
});

const ComposerPillPickerMsg = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  ChangedQuery: { value: Schema.String },
  SteppedHighlight: { delta: Schema.Literals([1, -1]) },
  SubmittedActive: {},
  ToggledOption: { id: Schema.String },
  CreatedTerm: { term: Schema.String },
});

const ComposerPillPickerEvents = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Toggled: { id: Schema.String },
  Picked: { id: Schema.String },
  AddedTerm: { term: Schema.String },
});

const filterOptions = (
  options: ReadonlyArray<PillPickerOption>,
  query: string,
): ReadonlyArray<PillPickerOption> => {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return options;
  }
  return options.filter(
    (opt) =>
      opt.label.toLowerCase().includes(needle) ||
      (opt.sublabel !== undefined && opt.sublabel.toLowerCase().includes(needle)) ||
      (opt.platform !== undefined &&
        opt.platform !== null &&
        opt.platform.toLowerCase().includes(needle)),
  );
};

const deliveryIconOf = (id: string | undefined) => {
  if (id === "future" || id === "schedule") {
    return Clock;
  }
  if (id === "publish") {
    return Send;
  }
  return CircleDashed;
};

const triggerIconOf = (kind: typeof PillPickerIconSchema.Type, selectedId: string | undefined) => {
  if (kind === "site") {
    return Globe;
  }
  if (kind === "delivery") {
    return deliveryIconOf(selectedId);
  }
  if (kind === "tags") {
    return Tag;
  }
  if (kind === "categories") {
    return Folder;
  }
  return Radio;
};

/**
 * Reusable `24px` composer property pill with a searchable floating popover.
 *
 * Powers multi-select **Platforms** (with true brand SVG logos & checkboxes),
 * single-select **Blog site** / **Site delivery**, and creatable **Tags** /
 * **Categories** inside `ComposerDialogShell`.
 */
export const ComposerPillPicker = Html.component({
  name: "ComposerPillPicker",
  restore: false,
  props: ComposerPillPickerProps,
  model: ComposerPillPickerModel,
  message: ComposerPillPickerMsg,
  events: ComposerPillPickerEvents,
}).make({
  init: () => ({ query: "", highlightedIndex: 0 }),
  update: {
    RequestedOpen: ($) =>
      $.props.disabled === true
        ? $.model
        : $.evolve({ query: "", highlightedIndex: 0 }).emit(
            ComposerPillPickerEvents.RequestedOpen(),
          ),

    RequestedClose: ($) =>
      $.evolve({ query: "", highlightedIndex: 0 }).emit(ComposerPillPickerEvents.RequestedClose()),

    ChangedQuery: ($, { value }) => $.evolve({ query: value, highlightedIndex: 0 }),

    SteppedHighlight: ($, { delta }) => {
      const filtered = filterOptions($.props.options, $.model.query);
      const trimmed = $.model.query.trim();
      const canCreate =
        $.props.mode === "tags" &&
        trimmed !== "" &&
        !$.props.options.some((opt) => opt.id.toLowerCase() === trimmed.toLowerCase()) &&
        !$.props.selectedIds.some((id) => id.toLowerCase() === trimmed.toLowerCase());
      const count = filtered.length + (canCreate ? 1 : 0);
      if (count <= 0) {
        return $.model;
      }
      return $.evolve({ highlightedIndex: ($.model.highlightedIndex + delta + count) % count });
    },

    SubmittedActive: ($) => {
      const filtered = filterOptions($.props.options, $.model.query);
      const trimmed = $.model.query.trim();
      const canCreate =
        $.props.mode === "tags" &&
        trimmed !== "" &&
        !$.props.options.some((opt) => opt.id.toLowerCase() === trimmed.toLowerCase()) &&
        !$.props.selectedIds.some((id) => id.toLowerCase() === trimmed.toLowerCase());
      const picked = filtered[$.model.highlightedIndex];
      if (picked !== undefined) {
        if ($.props.mode === "single") {
          return $.evolve({ query: "", highlightedIndex: 0 })
            .emit(ComposerPillPickerEvents.Picked({ id: picked.id }))
            .emit(ComposerPillPickerEvents.RequestedClose());
        }
        return $.emit(ComposerPillPickerEvents.Toggled({ id: picked.id }));
      }
      if (canCreate) {
        return $.evolve({ query: "", highlightedIndex: 0 }).emit(
          ComposerPillPickerEvents.AddedTerm({ term: trimmed }),
        );
      }
      return $.model;
    },

    ToggledOption: ($, { id }) => {
      if ($.props.mode === "single") {
        return $.evolve({ query: "", highlightedIndex: 0 })
          .emit(ComposerPillPickerEvents.Picked({ id }))
          .emit(ComposerPillPickerEvents.RequestedClose());
      }
      return $.emit(ComposerPillPickerEvents.Toggled({ id }));
    },

    CreatedTerm: ($, { term }) => {
      const clean = term.trim();
      if (clean === "") {
        return $.model;
      }
      return $.evolve({ query: "", highlightedIndex: 0 }).emit(
        ComposerPillPickerEvents.AddedTerm({ term: clean }),
      );
    },
  },
  view: (h, model) => {
    const selectedSet = new Set(h.props.selectedIds);
    const invalidSet = new Set(h.props.invalidIds ?? []);
    const hasInvalidSelection = (h.props.invalidIds?.length ?? 0) > 0;
    const selectedOptions = h.props.options.filter((opt) => selectedSet.has(opt.id));
    const filtered = filterOptions(h.props.options, model.query);
    const trimmed = model.query.trim();
    const canCreate =
      h.props.mode === "tags" &&
      trimmed !== "" &&
      !h.props.options.some((opt) => opt.id.toLowerCase() === trimmed.toLowerCase()) &&
      !h.props.selectedIds.some((id) => id.toLowerCase() === trimmed.toLowerCase());
    const hasSelection = h.props.selectedIds.length > 0;
    const isOverLimit =
      h.props.maxSelected !== undefined && h.props.selectedIds.length > h.props.maxSelected;
    const leadingPlatforms = selectedOptions
      .filter((opt) => opt.platform !== undefined && opt.platform !== null)
      .slice(0, 3);

    const renderTriggerLeading = () => {
      if (leadingPlatforms.length > 0) {
        return h.span.class("inline-flex items-center -space-x-1").children(
          ...leadingPlatforms.map((opt) =>
            h.span
              .key(`stack-${opt.id}`)
              .class(
                "inline-flex size-4 items-center justify-center rounded-full " +
                  "bg-surface-overlay ring-1 ring-surface-overlay",
              )
              .children(PlatformLogo(h, opt.platform!, { class: "size-3 shrink-0" })),
          ),
        );
      }
      if (h.props.iconKind === "delivery") {
        return icon(h, deliveryIconOf(h.props.selectedIds[0]), {
          class: "size-3 shrink-0 text-ink-secondary",
        });
      }
      return icon(h, triggerIconOf(h.props.iconKind, h.props.selectedIds[0]), {
        class: cn("size-3 shrink-0", hasSelection ? "text-ink-primary" : "text-ink-tertiary"),
      });
    };

    const renderOptionLeading = (opt: PillPickerOption) => {
      if (opt.platform !== undefined && opt.platform !== null) {
        return PlatformLogo(h, opt.platform, { class: "size-3.5 shrink-0" });
      }
      if (opt.color !== undefined) {
        return ChannelMark(h, { color: opt.color, platform: opt.platform ?? null });
      }
      if (h.props.iconKind === "delivery") {
        return icon(h, deliveryIconOf(opt.id), {
          class: "size-3.5 shrink-0 text-ink-secondary",
        });
      }
      return undefined;
    };

    return Popover(h, {
      key: `composer-pill-${h.props.iconKind}`,
      props: {
        open: h.props.open,
        side: "bottom",
        align: "start",
        sideOffset: 6,
      },
      onEmit: {
        RequestedOpen: () => ComposerPillPickerMsg.RequestedOpen(),
        RequestedClose: () => ComposerPillPickerMsg.RequestedClose(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.div.class("inline-flex").children(
          popover
            .trigger({
              element: h.button
                .attrs({
                  type: "button",
                  "aria-label": h.props.label,
                  "aria-describedby": h.props.invalid === true ? h.props.describedBy : undefined,
                  disabled: h.props.disabled === true ? "" : undefined,
                })
                .class(
                  cn(
                    "inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full " +
                      "border-[0.5px] px-2 text-[12px] leading-[1.35] font-medium whitespace-nowrap " +
                      "transition-[background-color,border-color,color] duration-120 " +
                      "disabled:cursor-not-allowed disabled:opacity-45",
                    hasSelection
                      ? "border-hairline bg-surface-overlay-control text-ink-primary hover:bg-surface-overlay-active"
                      : "border-hairline bg-surface-overlay-control text-ink-secondary hover:bg-surface-overlay-active hover:text-ink-primary",
                    h.props.open && "border-brand/60 bg-surface-overlay-active text-ink-primary",
                    (h.props.invalid === true || isOverLimit || hasInvalidSelection) &&
                      "border-danger-text/70 text-danger-text",
                  ),
                ),
            })
            .children(
              renderTriggerLeading(),
              h.span.class("max-w-[160px] truncate leading-[1.35]").children(h.props.triggerLabel),
              h.props.maxSelected !== undefined &&
                h.props.selectedIds.length > 0 &&
                h.span
                  .class(
                    cn(
                      "text-[10.5px] tabular-nums",
                      isOverLimit ? "text-danger-text" : "text-ink-tertiary",
                    ),
                  )
                  .children(`${h.props.selectedIds.length}/${h.props.maxSelected}`),
            ),

          popover.mounted &&
            PopoverPortal(h, popover)?.children(
              PopoverPositioner(h, popover).children(
                PopoverPopup(h, popover, {
                  size: "filter",
                  class: "w-[244px] overflow-hidden rounded-[12px] p-0",
                }).children(
                  // Search input header (36px, border-b hairline, optional shortcut badge)
                  h.div
                    .class(
                      "flex h-9 shrink-0 items-center gap-2 border-b-[0.5px] border-hairline px-3",
                    )
                    .children(
                      h.input
                        .attrs({
                          type: "text",
                          name: `pill-search-${h.props.iconKind}`,
                          placeholder: h.props.searchPlaceholder,
                          "aria-label": h.props.searchPlaceholder,
                          autofocus: "",
                          autocomplete: "off",
                        })
                        .prop("value", model.query)
                        .class(
                          "min-w-0 flex-1 border-0 bg-transparent text-[12.5px] text-ink-primary " +
                            "placeholder:text-ink-tertiary focus:outline-none",
                        )
                        .on("input", (event) =>
                          ComposerPillPickerMsg.ChangedQuery({
                            value: event.value,
                          }),
                        )
                        .on("keydown", (event) => {
                          if (event.key === "ArrowDown") {
                            return ComposerPillPickerMsg.SteppedHighlight({ delta: 1 });
                          }
                          if (event.key === "ArrowUp") {
                            return ComposerPillPickerMsg.SteppedHighlight({ delta: -1 });
                          }
                          if (event.key === "Enter") {
                            return ComposerPillPickerMsg.SubmittedActive();
                          }
                          return undefined;
                        }),
                      h.props.maxSelected !== undefined &&
                        h.span
                          .class(
                            cn(
                              "shrink-0 text-[11px] font-medium tabular-nums",
                              isOverLimit || hasInvalidSelection
                                ? "text-danger-text"
                                : "text-ink-tertiary",
                            ),
                          )
                          .children(`${h.props.selectedIds.length}/${h.props.maxSelected}`),
                      h.props.shortcutHint !== undefined &&
                        Kbd(h, { class: "text-[10px]" }).children(h.props.shortcutHint),
                    ),

                  // Option list
                  h.div
                    .attrs({ role: "group", "aria-label": h.props.label })
                    .class("flex max-h-[232px] flex-col overflow-y-auto p-1")
                    .children(
                      ...(filtered.length === 0 && !canCreate
                        ? [
                            h.p
                              .class("m-0 px-2.5 py-2 text-xs text-ink-tertiary")
                              .children(h.props.emptyLabel ?? t("composer.platformsEmpty")),
                          ]
                        : [
                            ...filtered.map((opt, idx) => {
                              const checked = selectedSet.has(opt.id);
                              const highlighted = idx === model.highlightedIndex;
                              const isMulti = h.props.mode !== "single";
                              return h.button
                                .key(`pill-opt-${opt.id}`)
                                .attrs({
                                  type: "button",
                                  ...(isMulti
                                    ? {
                                        role: "checkbox",
                                        "aria-checked": checked ? "true" : "false",
                                      }
                                    : { "aria-pressed": checked ? "true" : "false" }),
                                })
                                .class(
                                  cn(
                                    "group flex h-8 w-full cursor-pointer items-center gap-2 " +
                                      "rounded-[7px] px-2.5 text-left text-[13px] transition-colors duration-100",
                                    highlighted
                                      ? "bg-surface-overlay-control text-ink-primary"
                                      : "text-ink-secondary hover:bg-surface-overlay-control hover:text-ink-primary",
                                  ),
                                )
                                .on("click", ComposerPillPickerMsg.ToggledOption({ id: opt.id }))
                                .children(
                                  isMulti &&
                                    h.span
                                      .attr("aria-hidden", "true")
                                      .class(
                                        cn(
                                          "inline-flex size-3.5 shrink-0 items-center justify-center " +
                                            "rounded-[4px] border transition-colors duration-100",
                                          checked
                                            ? "border-brand bg-brand text-brand-foreground"
                                            : "border-control bg-transparent opacity-60 group-hover:opacity-100",
                                        ),
                                      )
                                      .children(
                                        checked &&
                                          icon(h, Check, { class: "size-2.5", strokeWidth: 2.5 }),
                                      ),
                                  renderOptionLeading(opt),
                                  h.span
                                    .class(
                                      cn(
                                        "min-w-0 flex-1 truncate font-[450]",
                                        invalidSet.has(opt.id) && "text-danger-text",
                                      ),
                                    )
                                    .children(opt.label),
                                  opt.sublabel !== undefined &&
                                    h.span
                                      .class("shrink-0 text-[11px] text-ink-tertiary")
                                      .children(opt.sublabel),
                                  !isMulti &&
                                    checked &&
                                    icon(h, Check, { class: "size-3.5 shrink-0 text-brand" }),
                                );
                            }),
                            canCreate &&
                              h.button
                                .key("pill-create-term")
                                .attrs({ type: "button" })
                                .class(
                                  cn(
                                    "flex h-8 w-full cursor-pointer items-center gap-2 rounded-[7px] " +
                                      "px-2.5 text-left text-[13px] transition-colors duration-100",
                                    model.highlightedIndex === filtered.length
                                      ? "bg-surface-overlay-control text-ink-primary"
                                      : "text-ink-secondary hover:bg-surface-overlay-control hover:text-ink-primary",
                                  ),
                                )
                                .on("click", ComposerPillPickerMsg.CreatedTerm({ term: trimmed }))
                                .children(
                                  icon(h, Plus, { class: "size-3.5 shrink-0 text-brand" }),
                                  h.span
                                    .class("truncate")
                                    .children(t("composer.addTerm", { term: trimmed })),
                                ),
                          ]),
                    ),
                  h.props.hint !== undefined &&
                    h.div
                      .key("pill-picker-hint")
                      .class(
                        cn(
                          "border-hairline border-t-[0.5px] px-3 py-1.5 text-[11px] leading-snug",
                          hasInvalidSelection || isOverLimit
                            ? "text-danger-text"
                            : "text-ink-tertiary",
                        ),
                      )
                      .children(h.props.hint),
                ),
              ),
            ),
        ),
    });
  },
});
