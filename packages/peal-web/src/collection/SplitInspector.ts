import * as Schema from "effect/Schema";
import { UiSchema, type View } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { X } from "lucide";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Button } from "#ui/button";
import { Collapsible } from "#ui/collapsible";
import {
  Drawer,
  DrawerBackdrop,
  DrawerPopup,
  DrawerPortal,
  DrawerTitle,
  DrawerViewport,
} from "#ui/drawer";
import { ResizeHandle } from "#ui/resize-handle";
import { Tabs, TabsList, TabsRoot, TabsTab } from "#ui/tabs";

export const DESKTOP_SPLIT_QUERY = "(width >= 1280px)";

const InspectorTabSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
});

const SplitInspectorProps = Schema.Struct({
  open: Schema.Boolean,
  title: Schema.String,
  ariaLabel: Schema.optionalKey(Schema.String),
  subtitle: Schema.optionalKey(Schema.String),
  tabs: Schema.optionalKey(Schema.Array(InspectorTabSchema)),
  activeTab: Schema.optionalKey(Schema.String),
  flushBody: Schema.optionalKey(Schema.Boolean),
  metricHeader: Schema.optionalKey(Schema.Boolean),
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
 * Responsive collapsible details / insights inspector (`⌘I` / `⌘⇧I`):
 * - Laptop & Wide Desktop (`>= 1280px`): renders inline inside `<main>` below
 *   the header as a resizable inset rounded card (`rounded-row`, `0.5px` subtle
 *   border, `bg-surface-subtle`, `shadow-canvas`) with zero backdrop or focus
 *   trap so list keyboard nav (`j`/`k`) updates the inspector live.
 * - Below Laptop (`< 1280px` — compact desktop, tablet, mobile): slides in as
 *   an accessible right-side `Drawer` overlay without squeezing the collection list.
 */
export const SplitInspector = Html.component({
  name: "SplitInspector",
  props: SplitInspectorProps,
  model: Schema.Struct({ isDesktop: Schema.Boolean }),
  message: SplitInspectorMsg,
  events: SplitInspectorEvents,
  slots: ["body", "headerActions"],
}).make({
  init: () => ({ isDesktop: true }),
  update: {
    MediaChanged: ($, { isDesktop }) =>
      $.model.isDesktop === isDesktop ? $.model : $.evolve({ isDesktop }),

    Closed: ($) => $.emit(SplitInspectorEvents.RequestedClose()),

    SelectedTab: ($, { id }) => $.emit(SplitInspectorEvents.SelectedTab({ id })),
  },
  subscriptions: ({ model, props }) => [
    HtmlSubscription.onMediaQuery(DESKTOP_SPLIT_QUERY, (isDesktop) =>
      SplitInspectorMsg.MediaChanged({ isDesktop }),
    ),
    ...(!model.isDesktop && props.open
      ? [
          HtmlSubscription.keySequences(
            [
              {
                key: "i",
                mod: true,
                shift: true,
                whileModal: true,
                whileTyping: true,
                message: SplitInspectorMsg.Closed(),
              },
              {
                key: "i",
                mod: true,
                shift: false,
                whileModal: true,
                whileTyping: true,
                message: SplitInspectorMsg.Closed(),
              },
            ],
            { preventDefault: true },
          ),
        ]
      : []),
  ],
  view: (h, model) => {
    const tabs = h.props.tabs ?? [];
    const metricHeader = h.props.metricHeader === true;
    const accessibleLabel = h.props.ariaLabel ?? h.props.title;

    const renderHeader = (titleNode: View.Content<typeof SplitInspectorMsg.Type>) =>
      h.div
        .class(
          metricHeader
            ? "flex shrink-0 flex-col gap-2 px-4 pt-3.5 pb-1 select-none"
            : "flex shrink-0 flex-col gap-2 border-b-[0.5px] border-hairline px-3.5 py-2.5 select-none",
        )
        .children(
          h.div.class("flex items-center justify-between gap-2").children(
            metricHeader
              ? h.div
                  .class("flex min-w-0 flex-1 items-baseline gap-1.5")
                  .children(
                    titleNode,
                    h.props.subtitle !== undefined &&
                      h.span.class("truncate text-xs text-ink-tertiary").children(h.props.subtitle),
                  )
              : h.div
                  .class("min-w-0 flex-1")
                  .children(
                    titleNode,
                    h.props.subtitle !== undefined &&
                      h.p
                        .class("m-0 mt-0.5 truncate text-[11px] text-ink-tertiary")
                        .children(h.props.subtitle),
                  ),
            h.div.class("flex shrink-0 items-center gap-0.5").children(
              h.slots.headerActions,
              Button(h, {
                variant: "pill-ghost",
                size: "icon-xs",
                onPress: SplitInspectorMsg.Closed(),
              })
                .attr("aria-label", t("collection.inspector.close"))
                .children(icon(h, X, { class: "size-3.5" })),
            ),
          ),
          tabs.length > 1 &&
            h.props.activeTab !== undefined &&
            Tabs(h, {
              key: "inspector-tabs",
              props: {
                value: h.props.activeTab,
                tabs: tabs.map((tab) => ({ value: tab.id })),
              },
              onEmit: {
                Selected: ({ value }) => SplitInspectorMsg.SelectedTab({ id: value }),
              },
              view: (tabParts) =>
                TabsRoot(h, tabParts).children(
                  TabsList(h, tabParts, { class: "flex w-full" }).children(
                    ...tabs.map((tab) =>
                      TabsTab(h, tabParts, { value: tab.id }).children(tab.label),
                    ),
                  ),
                ),
            }),
        );

    const renderBody = (isDrawer: boolean) => {
      let bodyClass = "min-h-0 flex-1 overflow-y-auto px-3.5 py-3";
      if (h.props.flushBody) {
        bodyClass = isDrawer
          ? "min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]"
          : "min-h-0 flex-1 overflow-y-auto";
      } else if (isDrawer) {
        bodyClass =
          "min-h-0 flex-1 overflow-y-auto px-3.5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]";
      }
      return h.div.class(bodyClass).children(h.slots.body);
    };

    if (model.isDesktop) {
      return Collapsible(h, {
        key: "desktop-inspector-collapsible",
        props: { open: h.props.open },
        onEmit: {
          Toggled: () => undefined,
          Settled: () => undefined,
        },
        view: (collapsible) =>
          collapsible
            .panel(
              h.div
                .attr("data-resize-continuous", "")
                .class(
                  "flex min-h-0 min-w-0 max-w-[min(654px,calc(100%-360px))] shrink-0 items-stretch overflow-hidden " +
                    "w-[var(--collapsible-panel-width)] " +
                    "transition-[width,opacity,translate] duration-[var(--peal-duration-layout)] ease-[var(--peal-ease-layout)] " +
                    "data-[starting-style]:w-0 data-[starting-style]:translate-x-2 data-[starting-style]:opacity-0 " +
                    "data-[ending-style]:w-0 data-[ending-style]:translate-x-2 data-[ending-style]:opacity-0",
                ),
            )
            ?.children(
              ResizeHandle(h, {
                cssVar: "--peal-inspector-width",
                storageKey: "peal.inspectorWidth",
                minWidth: 320,
                maxWidth: 640,
                defaultWidth: 440,
                collapseThreshold: 140,
                growDirection: "left",
                label: t("nav.resizeInspector"),
                onCollapse: SplitInspectorMsg.Closed(),
                class: "-mr-[3px]",
              }),
              h.aside
                .attr("aria-label", accessibleLabel)
                .class(
                  "mr-2 mb-2 flex min-w-0 w-[var(--peal-inspector-width,440px)] max-w-[calc(100%-10px)] flex-initial flex-col overflow-hidden " +
                    "rounded-row border-[0.5px] border-subtle bg-surface-subtle shadow-canvas",
                )
                .children(
                  renderHeader(
                    h.h2
                      .class(
                        metricHeader
                          ? "m-0 text-[18px] leading-none font-medium text-ink-primary tabular-nums"
                          : "m-0 truncate text-[13px] font-medium text-ink-primary",
                      )
                      .children(h.props.title),
                  ),
                  renderBody(false),
                ),
            ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
      });
    }

    return Drawer(h, {
      key: "inspector-drawer",
      props: {
        open: h.props.open,
        swipeDirection: "right",
        initialFocus: false,
      },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => SplitInspectorMsg.Closed(),
        Snapped: () => undefined,
        Settled: () => undefined,
      },
      view: (drawer) =>
        DrawerPortal(h, drawer)?.children(
          DrawerBackdrop(h, drawer),
          DrawerViewport(h, drawer, { side: "right" }).children(
            DrawerPopup(h, drawer, {
              side: "right",
              class:
                "w-full tablet:my-2 tablet:mr-2 tablet:h-[calc(100%-16px)] " +
                "tablet:w-[min(440px,calc(100vw-48px))] tablet:rounded-canvas " +
                "tablet:border-[0.5px] tablet:border-subtle",
            }).children(
              renderHeader(
                DrawerTitle(h, drawer, {
                  class: metricHeader
                    ? "text-[18px] leading-none font-medium tabular-nums"
                    : "truncate text-[13px]",
                }).children(h.props.title),
              ),
              renderBody(true),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
