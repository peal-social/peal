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
 * Reusable calm composer modal shell shared by `+ New post` and `+ New article`.
 *
 * Features a top breadcrumb/kind strip with Expand (`750px` ↔ `920px × 82dvh`)
 * and Close buttons, a borderless writing canvas slot, a compact pill property
 * bar, and a hairline action footer.
 */
export const ComposerDialogShell = Html.component({
  name: "ComposerDialogShell",
  restore: false,
  props: ComposerDialogShellProps,
  model: Schema.Null,
  message: ComposerDialogShellMsg,
  events: ComposerDialogShellEvents,
  slots: ["headerExtra", "body", "properties", "footerLeft", "footerActions"],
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
          DialogViewport(h, dialog).children(
            DialogPopup(h, dialog, {
              class: cn(
                "border-overlay flex flex-col overflow-hidden rounded-[16px] border-[0.5px] " +
                  "bg-surface-overlay shadow-modal p-0 " +
                  "transition-[width,max-width,height] duration-[var(--peal-duration-normal)] ease-[var(--peal-ease-out)]",
                h.props.expanded
                  ? "h-[min(84dvh,800px)] w-[min(940px,calc(100vw-24px))] max-w-none"
                  : "max-h-[min(86dvh,760px)] w-[min(750px,calc(100vw-24px))] max-w-none",
              ),
            }).children(
              // Top header bar: breadcrumb + kind pill + expand + close
              h.div
                .class("flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-2")
                .children(
                  h.div.class("flex min-w-0 items-center gap-1.5").children(
                    h.props.breadcrumb !== undefined &&
                      h.span
                        .class(
                          "inline-flex h-6 max-w-[160px] items-center truncate rounded-full " +
                            "border-[0.5px] border-hairline bg-surface-control px-2.5 " +
                            "text-[11.5px] font-medium text-ink-secondary",
                        )
                        .children(h.props.breadcrumb),
                    h.props.breadcrumb !== undefined &&
                      icon(h, ChevronRight, { class: "size-3 shrink-0 text-ink-tertiary" }),
                    DialogTitle(h, dialog, {
                      class:
                        "m-0 inline-flex h-6 items-center gap-1.5 text-xs font-medium text-ink-primary",
                    }).children(
                      icon(h, kindGlyph, { class: "size-3.5 text-ink-tertiary" }),
                      h.props.title,
                    ),
                    h.slots.headerExtra,
                  ),
                  h.div.class("flex shrink-0 items-center gap-1").children(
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

              // Borderless writing canvas
              h.div
                .class(
                  cn(
                    "flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pt-1 pb-3",
                    h.props.expanded && "px-7 pt-2",
                  ),
                )
                .children(h.slots.body),

              // Compact pill property strip
              h.slots.properties !== undefined &&
                h.div
                  .class("flex shrink-0 flex-wrap items-center gap-1.5 px-4 py-2.5")
                  .children(h.slots.properties),

              // Hairline footer bar
              h.div
                .class(
                  "flex shrink-0 items-center justify-between gap-2 " +
                    "border-t-[0.5px] border-hairline px-4 py-2.5",
                )
                .children(
                  h.div.class("flex min-w-0 items-center gap-2").children(h.slots.footerLeft),
                  h.div.class("flex shrink-0 items-center gap-1.5").children(h.slots.footerActions),
                ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
