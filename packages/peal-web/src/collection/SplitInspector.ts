import * as Schema from "effect/Schema";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Drawer, Tabs } from "effect/ui/kit";
import { X } from "lucide";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { DESKTOP_SPLIT_QUERY, matchMediaSubscription, readMediaQuery } from "#lib/media";
import { Button } from "#ui/button";
import { DrawerBackdrop, DrawerPopup, DrawerTitle, DrawerViewport } from "#ui/drawer";
import { TabsList, TabsTab } from "#ui/tabs";

const InspectorTabSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
});

const SplitInspectorProps = Schema.Struct({
  open: Schema.Boolean,
  title: Schema.String,
  subtitle: Schema.optionalKey(Schema.String),
  tabs: Schema.optionalKey(Schema.Array(InspectorTabSchema)),
  activeTab: Schema.optionalKey(Schema.String),
  /** Optional test override to deterministically verify desktop inset card vs compact/mobile drawer. */
  desktopOverride: Schema.optionalKey(Schema.Boolean),
});

const SplitInspectorMsg = UiSchema.TaggedEnum({
  MediaChanged: { isDesktop: Schema.Boolean },
  Closed: {},
  SelectedTab: { id: Schema.String },
});

const SplitInspectorEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  SelectedTab: { id: Schema.String },
});

/**
 * Responsive collapsible details inspector (`⌘I`):
 * - Wide Desktop (`> 1024px`): renders inline inside `<main>` below the header
 *   as a `420px` inset rounded card (`rounded-control`, `0.5px` hairline border,
 *   `bg-surface-subtle`) with zero backdrop or focus trap so list keyboard nav
 *   (`j`/`k`) updates the inspector live.
 * - Compact Desktop / Tablet / Mobile (`<= 1024px`): slides in as an accessible
 *   right-side `Drawer` overlay without squeezing the collection list.
 */
export const SplitInspector = Html.component({
  name: "SplitInspector",
  props: SplitInspectorProps,
  model: Schema.Struct({ isDesktop: Schema.Boolean }),
  message: SplitInspectorMsg,
  events: SplitInspectorEvents,
  slots: ["body"],
}).make({
  init: ({ props }) => ({
    isDesktop: props.desktopOverride ?? readMediaQuery(DESKTOP_SPLIT_QUERY, true),
  }),
  update: {
    MediaChanged: ($, { isDesktop }) =>
      $.model.isDesktop === isDesktop ? $.model : $.evolve({ isDesktop }),
    Closed: ($) => $.emit(SplitInspectorEvents.RequestedClose()),
    SelectedTab: ($, { id }) => $.emit(SplitInspectorEvents.SelectedTab({ id })),
  },
  subscriptions: ({ props }) =>
    props.desktopOverride !== undefined
      ? []
      : [
          matchMediaSubscription(DESKTOP_SPLIT_QUERY, (isDesktop) =>
            SplitInspectorMsg.MediaChanged({ isDesktop }),
          ),
        ],
  view: (h, model) => {
    const isDesktop = h.props.desktopOverride ?? model.isDesktop;
    const tabs = h.props.tabs ?? [];

    const renderHeader = (titleNode: View.Content<typeof SplitInspectorMsg.Type>) =>
      h.div
        .class(
          "flex shrink-0 flex-col gap-2 border-b-[0.5px] border-hairline px-3.5 py-2.5 select-none",
        )
        .children(
          h.div.class("flex items-center justify-between gap-2").children(
            h.div
              .class("min-w-0 flex-1")
              .children(
                titleNode,
                h.props.subtitle === undefined
                  ? undefined
                  : h.p
                      .class("m-0 mt-0.5 truncate text-[11px] text-ink-tertiary")
                      .children(h.props.subtitle),
              ),
            Button(h, {
              variant: "pill-ghost",
              size: "icon-xs",
              onPress: SplitInspectorMsg.Closed(),
            })
              .attr("aria-label", t("collection.inspector.close"))
              .children(icon(h, X, { class: "size-3.5" })),
          ),
          tabs.length > 1 && h.props.activeTab !== undefined
            ? Tabs(h, {
                key: "inspector-tabs",
                props: {
                  value: h.props.activeTab,
                  tabs: tabs.map((tab) => ({ value: tab.id })),
                },
                onEmit: {
                  Selected: ({ value }) => SplitInspectorMsg.SelectedTab({ id: value }),
                },
                view: (tabParts) =>
                  tabParts
                    .root(h.div.class("w-full"))
                    .children(
                      TabsList(h, tabParts, { class: "flex w-full" }).children(
                        ...tabs.map((tab) =>
                          TabsTab(h, tabParts, { value: tab.id }).children(tab.label),
                        ),
                      ),
                    ),
              })
            : undefined,
        );

    const renderBody = () =>
      h.div.class("flex-1 overflow-y-auto px-3.5 py-3").children(h.slots.body);

    if (isDesktop) {
      if (!h.props.open) {
        return h.span.class("hidden");
      }
      return h.aside
        .attr("aria-label", h.props.title)
        .class(
          "mr-2 mb-2 ml-1 flex w-[420px] shrink-0 flex-col overflow-hidden rounded-control " +
            "border-[0.5px] border-hairline bg-surface-subtle",
        )
        .children(
          renderHeader(
            h.h2
              .class("m-0 truncate text-[13px] font-medium text-ink-primary")
              .children(h.props.title),
          ),
          renderBody(),
        );
    }

    return Drawer(h, {
      key: "inspector-drawer",
      props: {
        open: h.props.open,
        swipeDirection: "right",
      },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => SplitInspectorMsg.Closed(),
        Snapped: () => undefined,
        Settled: () => undefined,
      },
      view: (drawer) =>
        h.div
          .class("contents")
          .children(
            drawer
              .portal(h.div)
              ?.children(
                DrawerBackdrop(h, drawer),
                DrawerViewport(h, drawer, { side: "right" }).children(
                  DrawerPopup(h, drawer, { side: "right", class: "w-[min(420px,92vw)]" }).children(
                    renderHeader(
                      DrawerTitle(h, drawer, { class: "truncate text-[13px]" }).children(
                        h.props.title,
                      ),
                    ),
                    renderBody(),
                  ),
                ),
              ),
          ),
    });
  },
});
