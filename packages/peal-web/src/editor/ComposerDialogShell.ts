import * as Schema from "effect/Schema";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { ChevronRight, FileText, Maximize2, Minimize2, SquarePen, X } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Button } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";

const ComposerKindSchema = Schema.Literals(["post", "article"]);

const ComposerDialogShellProps = Schema.Struct({
  open: Schema.Boolean,
  openSeq: Schema.Int,
  expanded: Schema.Boolean,
  busy: Schema.Boolean,
  kind: ComposerKindSchema,
  title: Schema.String,
  breadcrumb: Schema.optionalKey(Schema.String),
});

const ComposerDialogShellMsg = UiSchema.TaggedEnum({
  RequestedClose: {},
  ToggledExpand: {},
});

const ComposerDialogShellEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  ToggledExpand: {},
});

/**
 * Reusable double-frame composer modal shell shared by `+ New post` and `+ New article`.
 *
 * Anatomy:
 * - Top-anchored viewport (`pt-[min(104px,12vh)]`), `750px` compact ↔ `920px × 84dvh` expanded.
 * - Outer `21px`-radius chrome frame holding a `42px` top strip (kind pill, optional tabs,
 *   Expand & Close buttons).
 * - Concentric `15px`-radius elevated inner card (`mx-1.5 mb-1.5`) containing the borderless
 *   writing canvas and a single unified bottom bar (left `24px` property pills + right CTA).
 */
export const ComposerDialogShell = Html.component({
  name: "ComposerDialogShell",
  restore: false,
  props: ComposerDialogShellProps,
  model: Schema.Null,
  message: ComposerDialogShellMsg,
  events: ComposerDialogShellEvents,
  slots: ["headerExtra", "headerRightExtra", "body", "properties", "actions"],
}).make({
  init: () => null,
  update: {
    RequestedClose: ($) =>
      $.props.busy ? $.model : $.emit(ComposerDialogShellEvents.RequestedClose()),

    ToggledExpand: ($) =>
      $.props.busy ? $.model : $.emit(ComposerDialogShellEvents.ToggledExpand()),
  },
  view: (h): View.Content<typeof ComposerDialogShellMsg.Type> => {
    const kindGlyph = h.props.kind === "article" ? FileText : SquarePen;
    const expandLabel = h.props.expanded ? t("composer.collapse") : t("composer.expand");

    return Dialog(h, {
      key: `composer-shell-${h.props.kind}-${h.props.openSeq}`,
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => (h.props.busy ? undefined : ComposerDialogShellMsg.RequestedClose()),
        Settled: () => undefined,
      },
      view: (dialog) =>
        DialogPortal(h, dialog)?.children(
          DialogBackdrop(h, dialog),
          DialogViewport(h, dialog, {
            align: "top",
            class: "px-3 pt-[min(104px,12vh)] pb-6",
          }).children(
            DialogPopup(h, dialog, {
              class: cn(
                "border-overlay my-0 flex flex-col overflow-hidden rounded-[21px] border-[0.5px] " +
                  "bg-surface-subtle shadow-modal p-0 " +
                  "transition-[width,max-width,height] duration-[var(--peal-duration-normal)] ease-[var(--peal-ease-out)]",
                h.props.expanded
                  ? "h-[min(82dvh,780px)] w-[min(920px,calc(100vw-24px))] max-w-none"
                  : "max-h-[min(84dvh,740px)] w-[min(750px,calc(100vw-24px))] max-w-none",
              ),
            }).children(
              // Outer chrome top bar (42px)
              h.div
                .class("flex h-[42px] shrink-0 items-center justify-between gap-2 px-3")
                .children(
                  h.div.class("flex min-w-0 items-center gap-1").children(
                    h.props.breadcrumb !== undefined &&
                      h.span
                        .class(
                          "inline-flex h-6 max-w-[160px] items-center truncate rounded-full " +
                            "px-2 text-[12px] font-medium text-ink-tertiary",
                        )
                        .children(h.props.breadcrumb),
                    h.props.breadcrumb !== undefined &&
                      icon(h, ChevronRight, { class: "size-3 shrink-0 text-ink-tertiary" }),
                    DialogTitle(h, dialog, {
                      class:
                        "m-0 inline-flex h-6 items-center gap-1.5 rounded-full bg-surface-active " +
                        "px-2.5 text-[12px] leading-none font-medium text-ink-primary",
                    }).children(
                      icon(h, kindGlyph, { class: "size-3.5 text-ink-secondary" }),
                      h.props.title,
                    ),
                    h.slots.headerExtra,
                  ),
                  h.div.class("flex shrink-0 items-center gap-1").children(
                    h.slots.headerRightExtra,
                    Button(h, {
                      variant: "pill-ghost",
                      size: "icon-xs",
                      props: { disabled: h.props.busy },
                      onPress: ComposerDialogShellMsg.ToggledExpand(),
                    })
                      .attrs({
                        "aria-label": expandLabel,
                        title: expandLabel,
                        "aria-pressed": h.props.expanded ? "true" : "false",
                      })
                      .children(
                        icon(h, h.props.expanded ? Minimize2 : Maximize2, { class: "size-3.5" }),
                      ),
                    Button(h, {
                      variant: "pill-ghost",
                      size: "icon-xs",
                      props: { disabled: h.props.busy },
                      onPress: ComposerDialogShellMsg.RequestedClose(),
                    })
                      .attrs({
                        "aria-label": t("common.close"),
                        title: t("common.close"),
                      })
                      .children(icon(h, X, { class: "size-3.5" })),
                  ),
                ),

              // Concentric inner elevated writing card (radius = 21 - 6 = 15px)
              h.div
                .class(
                  "mx-[6px] mb-[6px] flex min-h-0 flex-1 flex-col overflow-hidden " +
                    "rounded-[15px] border-[0.5px] border-overlay bg-surface-overlay",
                )
                .children(
                  // Borderless writing canvas
                  h.div
                    .class(
                      cn(
                        "flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-3 pb-2",
                        h.props.expanded && "px-5 pt-4",
                      ),
                    )
                    .children(h.slots.body),

                  // Single unified bottom bar (left pills + right actions)
                  h.div
                    .class(
                      "flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 " +
                        "px-3 pt-1 pb-3",
                    )
                    .children(
                      h.div
                        .class("flex min-w-0 flex-wrap items-center gap-1.5")
                        .children(h.slots.properties),
                      h.div
                        .class("ml-auto flex shrink-0 items-center gap-2")
                        .children(h.slots.actions),
                    ),
                ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
