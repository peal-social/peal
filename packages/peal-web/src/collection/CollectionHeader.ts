import * as Schema from "effect/Schema";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { BarChart3, ChevronDown, PanelRight, Plus, Star } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { SidebarDrawerTrigger } from "#shell/Navigation";
import { Button } from "#ui/button";
import { Menu, MenuItem, MenuPopup, MenuPositioner, MenuTrigger } from "#ui/menu";
import { TooltipButton, TooltipProvider } from "#ui/tooltip";

const ViewTabItemSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
});

const MobileViewSelectProps = Schema.Struct({
  tabs: Schema.Array(ViewTabItemSchema),
  activeTab: Schema.String,
});

const MobileViewSelectMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  Picked: { id: Schema.String },
});

const MobileViewSelectEvents = UiSchema.TaggedEnum({
  Selected: { id: Schema.String },
});

/**
 * Compact dropdown pill rendered on mobile (`<= 640px`) when a collection has
 * more than 2 saved views so Row 2 never overflows horizontally.
 */
const MobileViewSelect = Html.component({
  name: "MobileViewSelect",
  props: MobileViewSelectProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: MobileViewSelectMsg,
  events: MobileViewSelectEvents,
}).make({
  init: () => ({ open: false }),
  update: {
    SetOpen: ($, { open }) => $.evolve({ open }),

    Picked: ($, { id }) => $.evolve({ open: false }).emit(MobileViewSelectEvents.Selected({ id })),
  },
  view: (h, model) => {
    const active = h.props.tabs.find((tab) => tab.id === h.props.activeTab) ?? h.props.tabs[0];
    if (active === undefined) {
      return h.span.class("hidden");
    }

    return Menu(h, {
      key: "mobile-view-menu",
      props: {
        open: model.open,
        side: "bottom",
        align: "start",
        sideOffset: 6,
        items: h.props.tabs.map((tab) => ({ value: tab.id, label: tab.label })),
      },
      onEmit: {
        Highlighted: () => undefined,
        RequestedOpen: () => MobileViewSelectMsg.SetOpen({ open: true }),
        RequestedClose: () => MobileViewSelectMsg.SetOpen({ open: false }),
        RequestedQuery: () => undefined,
        Picked: ({ value }) => MobileViewSelectMsg.Picked({ id: value }),
        Settled: () => undefined,
      },
      view: (menu) =>
        h.div.class("inline-flex min-w-0 max-w-full tablet:hidden").children(
          MenuTrigger(h, menu, {
            variant: "pill-active",
            size: "pill",
            class: "min-w-0 max-w-full",
          })
            .attr("aria-label", t("collection.views.select"))
            .children(
              h.span.class("truncate").children(active.label),
              icon(h, ChevronDown, { class: "size-3 text-ink-tertiary" }),
            ),
          menu.mounted &&
            MenuPositioner(h, menu).children(
              MenuPopup(h, menu).children(
                ...h.props.tabs.map((tab) =>
                  MenuItem(h, menu, { value: tab.id }).children(tab.label),
                ),
              ),
            ),
        ),
    });
  },
});

export interface CollectionHeaderOptions<Msg> {
  readonly title: string;
  readonly count?: number | undefined;
  readonly desktopSidebarToggle?: boolean | undefined;
  readonly favorite?: boolean | undefined;
  readonly onToggleFavorite?: Msg | undefined;
  readonly primaryAction?: { readonly label: string; readonly onPress: Msg } | undefined;
  readonly trailingAction?: View.Content<Msg> | undefined;
  readonly tabs?: ReadonlyArray<{ readonly id: string; readonly label: string }> | undefined;
  readonly activeTab?: string | undefined;
  readonly onSelectTab?: ((id: string) => Msg) | undefined;
  readonly filterControl?: View.Content<Msg> | undefined;
  readonly displayControl?: View.Content<Msg> | undefined;
  readonly insightsOpen?: boolean | undefined;
  readonly onToggleInsights?: Msg | undefined;
  readonly inspectorOpen?: boolean | undefined;
  readonly onToggleInspector?: Msg | undefined;
}

/**
 * Standardized two-tier `87.5px` (`44px` Row 1 + `43.5px` Row 2) collection
 * header shared across Posts, Inbox, Channels, Media, and Analytics screens.
 */
export const CollectionHeader = <Msg>(h: Html.H<Msg>, options: CollectionHeaderOptions<Msg>) => {
  const { primaryAction } = options;
  const tabs = options.tabs ?? [];
  const collapseTabsOnMobile = tabs.length > 2 && options.onSelectTab !== undefined;

  return TooltipProvider(h, {
    key: "collection-header-tooltips",
    props: { timeout: 400 },
    view: () =>
      h.header.class("flex shrink-0 flex-col bg-canvas select-none").children(
        // Row 1: 44px with 0.5px hairline divider
        h.div
          .class(
            "flex h-[44px] items-center justify-between gap-2 border-b-[0.5px] border-hairline px-2",
          )
          .children(
            h.div.class("flex min-w-0 items-center gap-1.5").children(
              SidebarDrawerTrigger(h, {
                key: "sidebar-trigger",
                props:
                  options.desktopSidebarToggle === undefined
                    ? {}
                    : { desktopCollapsible: options.desktopSidebarToggle },
              }),
              h.h1
                .class("m-0 truncate pl-1.5 text-[13px] font-medium text-ink-primary")
                .children(options.title),
              options.count !== undefined &&
                h.span
                  .class("shrink-0 text-xs text-ink-tertiary tabular-nums")
                  .children(String(options.count)),
              options.onToggleFavorite !== undefined &&
                TooltipButton(h, {
                  key: "header-favorite-btn",
                  props: {
                    label: t("collection.favorite"),
                    side: "bottom",
                    variant: "pill-ghost",
                    size: "icon-xs",
                    pressed: options.favorite === true,
                  },
                  onEmit: { Pressed: () => options.onToggleFavorite },
                  slots: {
                    icon: icon(h, Star, {
                      class: cn(
                        "size-3.5 transition-colors duration-150",
                        options.favorite === true
                          ? "fill-warning text-warning"
                          : "text-ink-tertiary",
                      ),
                    }),
                  },
                }),
            ),
            h.div.class("flex shrink-0 items-center gap-1").children(
              options.trailingAction,
              primaryAction !== undefined &&
                Button(h, {
                  variant: "pill-ghost",
                  size: "pill",
                  class:
                    "gap-1.5 px-2 text-ink-secondary hover:bg-surface-active hover:text-ink-primary tablet:pr-2.5 tablet:pl-2",
                  onPress: primaryAction.onPress,
                })
                  .attr("aria-label", primaryAction.label)
                  .children(
                    icon(h, Plus, { class: "size-3.5 shrink-0" }),
                    h.span.class("hidden tablet:inline").children(primaryAction.label),
                  ),
            ),
          ),
        // Row 2: 43.5px view tabs (left) + circular Filter / Display / Inspector pills (right)
        h.div.class("flex h-[43.5px] items-center justify-between gap-2 px-2").children(
          h.div.class("flex min-w-0 items-center gap-2").children(
            collapseTabsOnMobile &&
              options.activeTab !== undefined &&
              options.onSelectTab !== undefined &&
              MobileViewSelect(h, {
                key: "mobile-view-select",
                props: { tabs, activeTab: options.activeTab },
                onEmit: {
                  Selected: ({ id }) => options.onSelectTab!(id),
                },
              }),
            h.div
              .class(cn("items-center gap-2", collapseTabsOnMobile ? "tablet:flex hidden" : "flex"))
              .children(
                ...tabs.map((tab) => {
                  const active = options.activeTab === tab.id;
                  return Button(h, {
                    variant: active ? "pill-active" : "pill",
                    size: "pill",
                    class: active ? undefined : "text-ink-tertiary hover:text-ink-secondary",
                    onPress: options.onSelectTab?.(tab.id),
                  })
                    .attr("aria-pressed", active ? "true" : "false")
                    .children(tab.label);
                }),
              ),
          ),
          h.div.class("flex shrink-0 items-center gap-1.5").children(
            options.filterControl,
            options.displayControl,
            options.onToggleInsights !== undefined &&
              TooltipButton(h, {
                key: "header-insights-btn",
                props: {
                  label: t("analytics.lens.toggle"),
                  tooltipLabel:
                    options.insightsOpen === true
                      ? t("analytics.lens.close")
                      : t("analytics.insights"),
                  keys: ["⌘", "⇧", "I"],
                  side: "bottom",
                  variant: options.insightsOpen === true ? "pill-active" : "pill",
                  size: "icon-pill",
                  pressed: options.insightsOpen === true,
                },
                onEmit: { Pressed: () => options.onToggleInsights },
                slots: { icon: icon(h, BarChart3) },
              }),
            options.onToggleInspector !== undefined &&
              TooltipButton(h, {
                key: "header-inspector-btn",
                props: {
                  label: t("common.inspector"),
                  tooltipLabel:
                    options.inspectorOpen === true
                      ? t("common.closeInspector")
                      : t("common.inspector"),
                  keys: ["⌘", "I"],
                  side: "bottom",
                  variant: options.inspectorOpen === true ? "pill-active" : "pill",
                  size: "icon-pill",
                  pressed: options.inspectorOpen === true,
                },
                onEmit: { Pressed: () => options.onToggleInspector },
                slots: { icon: icon(h, PanelRight) },
              }),
          ),
        ),
      ),
  });
};
