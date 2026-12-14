import * as Schema from "effect/Schema";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { ArrowLeft, ChevronRight, PanelRight } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Button } from "#ui/button";

const StudioDocumentShellProps = Schema.Struct({
  backLabel: Schema.String,
  title: Schema.String,
  propertiesOpen: Schema.Boolean,
  propertiesLabel: Schema.optionalKey(Schema.String),
});

const StudioDocumentShellMsg = UiSchema.TaggedEnum({
  RequestedBack: {},
  ToggledProperties: {},
});

const StudioDocumentShellEvents = UiSchema.TaggedEnum({
  RequestedBack: {},
  ToggledProperties: {},
});

/**
 * Shared fullscreen document & post composer shell.
 *
 * Anatomy:
 * - Single `44px` calm breadcrumb header (`← Posts | Blogs › title`) with optional
 *   status badge, right-aligned compact actions, and a `PanelRight` properties toggle.
 * - Open two-column workspace on `bg-canvas` (zero heavy outer form cards):
 *   - Left: generous centered writing canvas (`max-w-[700px]`).
 *   - Right: collapsible `272px` calm Properties column (stacks cleanly below on mobile).
 */
export const StudioDocumentShell = Html.component({
  name: "StudioDocumentShell",
  restore: false,
  props: StudioDocumentShellProps,
  model: Schema.Null,
  message: StudioDocumentShellMsg,
  events: StudioDocumentShellEvents,
  slots: ["headerBadge", "headerActions", "canvas", "properties"],
}).make({
  init: () => null,
  update: {
    RequestedBack: ($) => $.emit(StudioDocumentShellEvents.RequestedBack()),

    ToggledProperties: ($) => $.emit(StudioDocumentShellEvents.ToggledProperties()),
  },
  view: (h): View.Content<typeof StudioDocumentShellMsg.Type> => {
    const propsLabel = h.props.propertiesLabel ?? t("composer.studio.properties");
    const toggleLabel = h.props.propertiesOpen
      ? t("composer.studio.hideProperties")
      : t("composer.studio.showProperties");

    return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas").children(
      // Single-tier 44px breadcrumb header
      h.header
        .class(
          "flex h-11 shrink-0 items-center justify-between gap-3 " +
            "border-b-[0.5px] border-hairline px-3.5",
        )
        .children(
          h.div.class("flex min-w-0 items-center gap-1.5").children(
            Button(h, {
              variant: "pill-ghost",
              size: "pill-compact",
              onPress: StudioDocumentShellMsg.RequestedBack(),
            }).children(icon(h, ArrowLeft, { class: "size-3.5" }), h.props.backLabel),
            icon(h, ChevronRight, { class: "size-3 shrink-0 text-ink-tertiary" }),
            h.span
              .class("truncate text-[12.5px] font-medium text-ink-primary")
              .children(h.props.title),
            h.slots.headerBadge,
          ),
          h.div.class("flex shrink-0 items-center gap-1.5").children(
            h.slots.headerActions,
            Button(h, {
              variant: h.props.propertiesOpen ? "pill-active" : "pill-ghost",
              size: "icon-xs",
              onPress: StudioDocumentShellMsg.ToggledProperties(),
            })
              .attrs({
                "aria-label": toggleLabel,
                title: toggleLabel,
                "aria-pressed": h.props.propertiesOpen ? "true" : "false",
              })
              .children(icon(h, PanelRight, { class: "size-3.5" })),
          ),
        ),

      // Open two-column body: fluid writing canvas + collapsible Properties rail
      h.div
        .class(
          "flex min-h-0 flex-1 flex-col overflow-y-auto tablet:flex-row tablet:overflow-hidden",
        )
        .children(
          h.div
            .class("min-h-0 flex-1 tablet:overflow-y-auto")
            .children(
              h.div
                .class(
                  "mx-auto flex w-full max-w-[700px] flex-col px-6 py-7 tablet:px-12 tablet:py-9",
                )
                .children(h.slots.canvas),
            ),

          h.props.propertiesOpen &&
            h.aside
              .key("studio-properties-rail")
              .attrs({ "aria-label": propsLabel })
              .class(
                cn(
                  "border-hairline bg-canvas shrink-0 border-t-[0.5px] px-5 py-6 " +
                    "tablet:w-[272px] tablet:overflow-y-auto tablet:border-t-0 tablet:border-l-[0.5px]",
                ),
              )
              .children(h.slots.properties),
        ),
    );
  },
});
