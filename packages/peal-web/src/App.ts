import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Checkbox, Popover } from "effect/ui/kit";
import { Bell, ListFilter, Moon, PanelRight, Plus, SlidersHorizontal, Sparkles, Sun } from "lucide";
import { t } from "#lib/i18n";
import { icon, PealMark } from "#lib/icons";
import { PersistTheme, readDocumentTheme, ThemeModeSchema } from "#lib/theme";
import { Avatar } from "#ui/avatar";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { CheckboxRoot } from "#ui/checkbox";
import { Empty } from "#ui/empty";
import { EmptyPostsIllustration } from "#ui/empty-illustrations";
import { Input } from "#ui/input";
import { Kbd } from "#ui/kbd";
import { PopoverDescription, PopoverPopup, PopoverPositioner, PopoverTitle } from "#ui/popover";
import { Separator } from "#ui/separator";
import { Switch } from "#ui/switch";

export const AppMessage = UiSchema.TaggedEnum({
  ToggledTheme: {},
  SelectedTab: { tab: Schema.Literals(["all", "scheduled", "drafts"]) },
  ToggledDisplayPopover: { open: Schema.Boolean },
  ToggledCompactMode: { checked: Schema.Boolean },
  ToggledItemCheck: { checked: Schema.Boolean },
  UpdatedFilterQuery: { value: Schema.String },
});

const AppModel = Schema.Struct({
  theme: ThemeModeSchema,
  tab: Schema.Literals(["all", "scheduled", "drafts"]),
  displayOpen: Schema.Boolean,
  compactMode: Schema.Boolean,
  itemChecked: Schema.Boolean,
  filterQuery: Schema.String,
});

const tabs = [
  { id: "all", label: "All posts" },
  { id: "scheduled", label: "Scheduled" },
  { id: "drafts", label: "Drafts" },
] as const;

/**
 * PR #2 foundation shell preview verifying the extracted LCH Light/Dark token
 * ladder, 0.5px pill rings, inset canvas geometry, and `#ui/*` kit primitives.
 * Replaced by the full two-column App Shell + Router in PR #3.
 */
export const App = Html.component({
  name: "PealWebFoundation",
  model: AppModel,
  message: AppMessage,
}).make({
  init: () => ({
    theme: readDocumentTheme(),
    tab: "all",
    displayOpen: false,
    compactMode: false,
    itemChecked: false,
    filterQuery: "",
  }),
  update: {
    ToggledTheme: ($) => {
      const next = $.model.theme === "dark" ? "light" : "dark";
      return $.evolve({ theme: next }).run(PersistTheme.make({ theme: next }).pipe(Command.asNoop));
    },
    SelectedTab: ($, { tab }) => $.evolve({ tab }),
    ToggledDisplayPopover: ($, { open }) => $.evolve({ displayOpen: open }),
    ToggledCompactMode: ($, { checked }) => $.evolve({ compactMode: checked }),
    ToggledItemCheck: ($, { checked }) => $.evolve({ itemChecked: checked }),
    UpdatedFilterQuery: ($, { value }) => $.evolve({ filterQuery: value }),
  },
  view: (h, model) =>
    h.div.class("flex h-dvh w-full bg-chrome text-ink-primary").children(
      h.main
        .class(
          "relative flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas " +
            "sidebar:m-2 sidebar:rounded-canvas sidebar:border-[0.5px] sidebar:border-hairline sidebar:shadow-canvas",
        )
        .children(
          h.header.class("flex shrink-0 flex-col bg-canvas").children(
            // Row 1 (44px, 0.5px bottom hairline)
            h.div
              .class(
                "flex h-[44px] items-center justify-between border-b-[0.5px] border-hairline px-2",
              )
              .children(
                h.div
                  .class("flex items-center gap-2 pl-1.5")
                  .children(
                    PealMark(h, { class: "size-4" }),
                    h.h1
                      .class("m-0 text-[13px] font-medium text-ink-primary")
                      .children(t("posts.title")),
                  ),
                h.div.class("flex items-center gap-1").children(
                  Button(h, {
                    variant: "pill-ghost",
                    size: "icon-pill",
                    onPress: AppMessage.ToggledTheme(),
                  })
                    .attr("aria-label", t("theme.toggle"))
                    .children(icon(h, model.theme === "dark" ? Sun : Moon)),
                  Button(h, {
                    variant: "pill-ghost",
                    size: "icon-pill",
                  })
                    .attr("aria-label", "Notifications")
                    .children(icon(h, Bell)),
                  Button(h, {
                    variant: "pill-ghost",
                    size: "pill",
                  }).children(
                    icon(h, Plus),
                    h.span.class("hidden desktop:inline").children(t("posts.new")),
                  ),
                ),
              ),
            // Row 2 (43.5px, pill tabs left + circular action pills right)
            h.div.class("flex h-[43.5px] items-center justify-between gap-2 px-2").children(
              h.div.class("flex items-center gap-1").children(
                ...tabs.map((item) =>
                  Button(h, {
                    variant: model.tab === item.id ? "pill-active" : "pill",
                    size: "pill",
                    onPress: AppMessage.SelectedTab({ tab: item.id }),
                  })
                    .attr("aria-pressed", model.tab === item.id ? "true" : "false")
                    .children(item.label),
                ),
              ),
              h.div.class("flex items-center gap-1.5").children(
                Button(h, {
                  variant: "pill",
                  size: "icon-pill",
                })
                  .attr("aria-label", t("common.filter"))
                  .children(icon(h, ListFilter)),
                Popover(h, {
                  key: "display-options",
                  props: {
                    open: model.displayOpen,
                    side: "bottom",
                    align: "end",
                    sideOffset: 6,
                  },
                  onEmit: {
                    RequestedOpen: () => AppMessage.ToggledDisplayPopover({ open: true }),
                    RequestedClose: () => AppMessage.ToggledDisplayPopover({ open: false }),
                    Settled: () => undefined,
                  },
                  view: (popover) =>
                    h.div.class("contents").children(
                      popover
                        .trigger({
                          element: Button(h, {
                            variant: "pill",
                            size: "icon-pill",
                          }).attr("aria-label", t("common.display")),
                        })
                        .children(icon(h, SlidersHorizontal)),
                      popover.portal(h.div)?.children(
                        PopoverPositioner(h, popover).children(
                          PopoverPopup(h, popover, {
                            size: "display",
                          }).children(
                            PopoverTitle(h, popover).children("Display"),
                            PopoverDescription(h, popover).children(
                              "Adjust density and visible properties.",
                            ),
                            Separator(h, { class: "my-2.5" }),
                            h.div.class("flex items-center justify-between").children(
                              h.span.class("text-xs text-ink-secondary").children("Compact rows"),
                              Switch(h, {
                                label: "Compact rows",
                                props: { checked: model.compactMode },
                                onToggle: ({ checked }) =>
                                  AppMessage.ToggledCompactMode({
                                    checked,
                                  }),
                              }),
                            ),
                          ),
                        ),
                      ),
                    ),
                }),
                Button(h, {
                  variant: "pill",
                  size: "icon-pill",
                })
                  .attr("aria-label", t("common.inspector"))
                  .children(icon(h, PanelRight)),
                Button(h, {
                  variant: "pill",
                  size: "pill",
                }).children(icon(h, Sparkles), t("nav.agent")),
              ),
            ),
          ),
          // Inset group header + sample primitive row + empty state
          h.div.class("flex flex-1 flex-col overflow-y-auto pb-8").children(
            h.div
              .class(
                "mx-2 flex h-9 items-center justify-between rounded-control bg-surface-subtle px-3",
              )
              .children(
                h.div
                  .class("flex items-center gap-2")
                  .children(
                    h.span.class("text-[13px] font-medium text-ink-primary").children("Scheduled"),
                    h.span.class("text-xs text-ink-tertiary tabular-nums").children("1"),
                  ),
                Kbd(h).children("C"),
              ),
            h.div
              .class(
                "mx-2 mt-1 flex items-center justify-between gap-3 rounded-control px-3 " +
                  "hover:bg-surface-active " +
                  (model.compactMode ? "h-9" : "h-11"),
              )
              .children(
                h.div.class("flex min-w-0 items-center gap-2.5").children(
                  Checkbox(h, {
                    key: "sample-row-check",
                    props: { checked: model.itemChecked },
                    onEmit: {
                      Toggled: ({ checked }) => AppMessage.ToggledItemCheck({ checked }),
                    },
                    view: (cb) => CheckboxRoot(h, cb, { label: "Select post PEAL-104" }),
                  }),
                  h.span
                    .class("shrink-0 text-[13px] font-[450] tracking-[-0.02em] text-ink-tertiary")
                    .children("PEAL-104"),
                  h.span
                    .class("truncate text-[13px] font-medium text-ink-primary")
                    .children("Spring product launch carousel across channels"),
                ),
                h.div
                  .class("hidden items-center gap-2 tablet:flex")
                  .children(
                    Badge(h).children(BadgeDot(h, "#36b37e"), "Ready"),
                    Badge(h, { variant: "brand" }).children("Campaign"),
                    Avatar(h, { key: "author-1", name: "Alex Martin" }),
                  ),
              ),
            h.div.class("mx-2 mt-3 max-w-xs px-1").children(
              Input(h, {
                props: { value: model.filterQuery },
                onUpdate: ({ value }) => AppMessage.UpdatedFilterQuery({ value }),
              }).attrs({
                "aria-label": "Filter posts",
                placeholder: "Filter posts…",
              }),
            ),
            Empty(h, {
              illustration: EmptyPostsIllustration(h),
              title: t("posts.empty.title"),
              description: t("posts.empty.description"),
              action: Button(h, { variant: "default", size: "sm" }).children(
                icon(h, Plus),
                t("posts.new"),
              ),
            }),
          ),
        ),
    ),
});
