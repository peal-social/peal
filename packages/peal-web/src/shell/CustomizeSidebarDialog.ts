import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Dialog, Select } from "effect/ui/kit";
import { ArrowDown, ArrowUp, GripVertical, RotateCcw, X } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import {
  isDefaultSidebarConfig,
  moveSidebarItemTo,
  sectionSpecById,
  setSidebarItemVisible,
  SidebarGroupIdSchema,
  SidebarSectionIdSchema,
  stepSidebarItem,
  swapSidebarGroups,
  type SidebarGroupId,
  type SidebarSectionId,
} from "#shell/sections";
import { Button } from "#ui/button";
import {
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";

const ITEM_DRAG_MIME = "application/x-peal-sidebar-item";
const GROUP_DRAG_MIME = "application/x-peal-sidebar-group";

const CustomizeMsg = UiSchema.TaggedEnum({
  Closed: {},
  SwappedGroups: {},
  SteppedItem: { item: SidebarSectionIdSchema, delta: Schema.Literals([-1, 1]) },
  DroppedItemOnItem: {
    item: SidebarSectionIdSchema,
    targetGroup: SidebarGroupIdSchema,
    targetIndex: Schema.Finite,
  },
  DroppedItemOnGroup: {
    item: SidebarSectionIdSchema,
    targetGroup: SidebarGroupIdSchema,
  },
  SetItemVisibility: {
    item: SidebarSectionIdSchema,
    visible: Schema.Boolean,
  },
  SetOpenSelect: {
    item: Schema.NullOr(SidebarSectionIdSchema),
  },
  SetDragOver: {
    item: Schema.NullOr(SidebarSectionIdSchema),
    group: Schema.NullOr(SidebarGroupIdSchema),
  },
  ResetDefaults: {},
});

const CustomizeModel = Schema.Struct({
  openSelectItem: Schema.NullOr(SidebarSectionIdSchema),
  dragOverItem: Schema.NullOr(SidebarSectionIdSchema),
  dragOverGroup: Schema.NullOr(SidebarGroupIdSchema),
});

const decodeSectionId = (raw: string | undefined): SidebarSectionId | null =>
  raw === "posts" ||
  raw === "channels" ||
  raw === "media" ||
  raw === "analytics" ||
  raw === "settings"
    ? raw
    : null;

const decodeGroupId = (raw: string | undefined): SidebarGroupId | null =>
  raw === "personal" || raw === "workspace" ? raw : null;

const groupLabel = (group: SidebarGroupId): string =>
  group === "personal" ? t("nav.personal") : t("nav.workspace");

/**
 * Isolated sibling dialog allowing users to reorder their Personal and Workspace
 * sidebar sections and destinations (via drag-and-drop or keyboard controls)
 * and toggle item visibility without re-rendering `<main>`.
 */
export const CustomizeSidebarDialog = Html.component({
  name: "CustomizeSidebarDialog",
  restore: false,
  model: CustomizeModel,
  message: CustomizeMsg,
  reads: { shell: ShellUiProvider },
}).make({
  init: () => ({
    openSelectItem: null,
    dragOverItem: null,
    dragOverGroup: null,
  }),
  update: {
    Closed: ($) =>
      $.evolve({
        openSelectItem: null,
        dragOverItem: null,
        dragOverGroup: null,
      }).send(ShellUiProvider, ShellUiMessage.CloseCustomizeSidebar()),
    SwappedGroups: ($) =>
      $.evolve({ dragOverItem: null, dragOverGroup: null }).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: swapSidebarGroups($.reads.shell.sidebarConfig),
        }),
      ),
    SteppedItem: ($, { item, delta }) =>
      $.evolve({ openSelectItem: null }).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: stepSidebarItem($.reads.shell.sidebarConfig, item, delta),
        }),
      ),
    DroppedItemOnItem: ($, { item, targetGroup, targetIndex }) =>
      $.evolve({ dragOverItem: null, dragOverGroup: null }).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: moveSidebarItemTo($.reads.shell.sidebarConfig, item, targetGroup, targetIndex),
        }),
      ),
    DroppedItemOnGroup: ($, { item, targetGroup }) => {
      const current = $.reads.shell.sidebarConfig;
      const targetIndex = current[targetGroup].length;
      return $.evolve({ dragOverItem: null, dragOverGroup: null }).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: moveSidebarItemTo(current, item, targetGroup, targetIndex),
        }),
      );
    },
    SetItemVisibility: ($, { item, visible }) =>
      $.evolve({ openSelectItem: null }).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: setSidebarItemVisible($.reads.shell.sidebarConfig, item, visible),
        }),
      ),
    SetOpenSelect: ($, { item }) =>
      $.model.openSelectItem === item ? $.model : $.evolve({ openSelectItem: item }),
    SetDragOver: ($, { item, group }) =>
      $.model.dragOverItem === item && $.model.dragOverGroup === group
        ? $.model
        : $.evolve({ dragOverItem: item, dragOverGroup: group }),
    ResetDefaults: ($) =>
      $.evolve({
        openSelectItem: null,
        dragOverItem: null,
        dragOverGroup: null,
      }).send(ShellUiProvider, ShellUiMessage.ResetSidebarConfig()),
  },
  view: (h, model) => {
    const { customizeSidebarOpen, sidebarConfig } = h.reads.shell;
    const hiddenSet = new Set<SidebarSectionId>(sidebarConfig.hidden);
    const totalVisible =
      sidebarConfig.personal.length + sidebarConfig.workspace.length - hiddenSet.size;
    const flatOrder: ReadonlyArray<SidebarSectionId> = sidebarConfig.groupOrder.flatMap(
      (group) => sidebarConfig[group],
    );
    const firstGlobalId = flatOrder[0] ?? null;
    const lastGlobalId = flatOrder[flatOrder.length - 1] ?? null;
    const isDefault = isDefaultSidebarConfig(sidebarConfig);

    return Dialog(h, {
      key: "customize-sidebar-dialog",
      props: { open: customizeSidebarOpen },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => CustomizeMsg.Closed(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        dialog.portal(h.div)?.children(
          DialogBackdrop(h, dialog),
          DialogViewport(h, dialog).children(
            DialogPopup(h, dialog, { class: "max-w-[460px] p-0" }).children(
              // Header
              h.div
                .class(
                  "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-5 py-3.5",
                )
                .children(
                  h.div
                    .class("min-w-0")
                    .children(
                      DialogTitle(h, dialog).children(t("nav.customizeSidebarTitle")),
                      DialogDescription(h, dialog, { class: "sr-only" }).children(
                        t("nav.customizeSidebarDescription"),
                      ),
                    ),
                  dialog
                    .close(
                      Button(h, {
                        variant: "pill-ghost",
                        size: "icon-xs",
                      }),
                    )
                    .attr("aria-label", t("common.close"))
                    .children(icon(h, X, { class: "size-3.5" })),
                ),
              // Body: Personal & Workspace sections in user's preferred groupOrder
              h.div.class("flex flex-col gap-5 px-5 py-4").children(
                ...sidebarConfig.groupOrder.map((groupId, groupIdx) => {
                  const items = sidebarConfig[groupId];
                  const heading = groupLabel(groupId);
                  const isGroupDragOver = model.dragOverGroup === groupId;

                  return h.section
                    .key(`customize-group-${groupId}`)
                    .attr("aria-label", heading)
                    .class("flex flex-col gap-2")
                    .children(
                      // Section heading + drag/reorder control for Personal <-> Workspace order
                      h.div
                        .class(
                          cn(
                            "flex items-center justify-between gap-2 rounded-control px-1 py-0.5 select-none",
                            isGroupDragOver && "bg-brand-soft/60",
                          ),
                        )
                        .draggable({ [GROUP_DRAG_MIME]: groupId }, { effectAllowed: "move" })
                        .dropTarget({
                          accepts: [GROUP_DRAG_MIME, ITEM_DRAG_MIME],
                          dropEffect: "move",
                        })
                        .on("dragenter", CustomizeMsg.SetDragOver({ item: null, group: groupId }))
                        .on("dragleave", CustomizeMsg.SetDragOver({ item: null, group: null }))
                        .on("dragend", CustomizeMsg.SetDragOver({ item: null, group: null }))
                        .on("drop", ({ data }) => {
                          const draggedGroup = decodeGroupId(data[GROUP_DRAG_MIME]);
                          if (draggedGroup !== null && draggedGroup !== groupId) {
                            return CustomizeMsg.SwappedGroups();
                          }
                          const draggedItem = decodeSectionId(data[ITEM_DRAG_MIME]);
                          if (draggedItem !== null) {
                            return CustomizeMsg.DroppedItemOnGroup({
                              item: draggedItem,
                              targetGroup: groupId,
                            });
                          }
                          return CustomizeMsg.SetDragOver({ item: null, group: null });
                        })
                        .children(
                          h.div.class("flex items-center gap-1.5").children(
                            icon(h, GripVertical, {
                              class: "size-3 cursor-grab text-ink-tertiary active:cursor-grabbing",
                            }),
                            h.h3
                              .class("m-0 text-xs font-medium text-ink-secondary")
                              .children(heading),
                          ),
                          Button(h, {
                            variant: "pill-ghost",
                            size: "icon-xs",
                            onPress: CustomizeMsg.SwappedGroups(),
                          })
                            .attr(
                              "aria-label",
                              groupIdx === 0
                                ? t("nav.moveSectionDown", { section: heading })
                                : t("nav.moveSectionUp", { section: heading }),
                            )
                            .children(
                              icon(h, groupIdx === 0 ? ArrowDown : ArrowUp, { class: "size-3" }),
                            ),
                        ),
                      // Section items card
                      h.div
                        .class(
                          cn(
                            "overflow-hidden rounded-control border-[0.5px] border-hairline bg-surface-subtle " +
                              "divide-y-[0.5px] divide-hairline",
                            isGroupDragOver && "border-brand",
                          ),
                        )
                        .children(
                          ...(items.length === 0
                            ? [
                                h.div
                                  .class(
                                    "flex h-10 items-center justify-center px-3 text-xs text-ink-tertiary select-none",
                                  )
                                  .dropTarget({ accepts: [ITEM_DRAG_MIME], dropEffect: "move" })
                                  .on(
                                    "dragenter",
                                    CustomizeMsg.SetDragOver({ item: null, group: groupId }),
                                  )
                                  .on(
                                    "dragleave",
                                    CustomizeMsg.SetDragOver({ item: null, group: null }),
                                  )
                                  .on("drop", ({ data }) => {
                                    const draggedItem = decodeSectionId(data[ITEM_DRAG_MIME]);
                                    return draggedItem === null
                                      ? CustomizeMsg.SetDragOver({ item: null, group: null })
                                      : CustomizeMsg.DroppedItemOnGroup({
                                          item: draggedItem,
                                          targetGroup: groupId,
                                        });
                                  })
                                  .children(t("nav.emptySectionDrop")),
                              ]
                            : items.map((itemId, itemIdx) => {
                                const spec = sectionSpecById[itemId];
                                const label = t(spec.labelKey);
                                const isVisible = !hiddenSet.has(itemId);
                                const cannotHide = isVisible && totalVisible <= 1;
                                const isRowDragOver = model.dragOverItem === itemId;
                                const isFirstGlobal = itemId === firstGlobalId;
                                const isLastGlobal = itemId === lastGlobalId;

                                return h.div
                                  .key(`customize-item-${itemId}`)
                                  .class(
                                    cn(
                                      "flex h-10 items-center justify-between gap-2 px-3 " +
                                        "transition-[background-color,border-color] duration-120 select-none",
                                      isRowDragOver && "bg-brand-soft/60",
                                      !isVisible && "opacity-65",
                                    ),
                                  )
                                  .draggable(
                                    { [ITEM_DRAG_MIME]: itemId },
                                    { effectAllowed: "move" },
                                  )
                                  .dropTarget({ accepts: [ITEM_DRAG_MIME], dropEffect: "move" })
                                  .on(
                                    "dragenter",
                                    CustomizeMsg.SetDragOver({ item: itemId, group: null }),
                                  )
                                  .on(
                                    "dragleave",
                                    CustomizeMsg.SetDragOver({ item: null, group: null }),
                                  )
                                  .on(
                                    "dragend",
                                    CustomizeMsg.SetDragOver({ item: null, group: null }),
                                  )
                                  .on("drop", ({ data }) => {
                                    const draggedItem = decodeSectionId(data[ITEM_DRAG_MIME]);
                                    if (draggedItem === null || draggedItem === itemId) {
                                      return CustomizeMsg.SetDragOver({ item: null, group: null });
                                    }
                                    return CustomizeMsg.DroppedItemOnItem({
                                      item: draggedItem,
                                      targetGroup: groupId,
                                      targetIndex: itemIdx,
                                    });
                                  })
                                  .children(
                                    h.div.class("flex min-w-0 items-center gap-2").children(
                                      icon(h, GripVertical, {
                                        class:
                                          "size-3.5 shrink-0 cursor-grab text-ink-tertiary active:cursor-grabbing",
                                      }),
                                      icon(h, spec.iconNode, {
                                        class: "size-3.5 shrink-0 text-ink-tertiary",
                                      }),
                                      h.span
                                        .class("truncate text-[13px] font-[450] text-ink-primary")
                                        .children(label),
                                    ),
                                    h.div.class("flex shrink-0 items-center gap-1").children(
                                      Button(h, {
                                        variant: "pill-ghost",
                                        size: "icon-xs",
                                        props: { disabled: isFirstGlobal },
                                        onPress: CustomizeMsg.SteppedItem({
                                          item: itemId,
                                          delta: -1,
                                        }),
                                      })
                                        .attr("aria-label", t("nav.moveUp", { item: label }))
                                        .children(icon(h, ArrowUp, { class: "size-3" })),
                                      Button(h, {
                                        variant: "pill-ghost",
                                        size: "icon-xs",
                                        props: { disabled: isLastGlobal },
                                        onPress: CustomizeMsg.SteppedItem({
                                          item: itemId,
                                          delta: 1,
                                        }),
                                      })
                                        .attr("aria-label", t("nav.moveDown", { item: label }))
                                        .children(icon(h, ArrowDown, { class: "size-3" })),
                                      Select(h, {
                                        key: `visibility-${itemId}`,
                                        props: {
                                          open: model.openSelectItem === itemId,
                                          modal: false,
                                          value: isVisible ? "show" : "hide",
                                          disabled: cannotHide,
                                          side: "bottom",
                                          align: "end",
                                          sideOffset: 4,
                                          items: [
                                            { value: "show", label: t("nav.alwaysShow") },
                                            { value: "hide", label: t("nav.hideFromSidebar") },
                                          ],
                                        },
                                        onEmit: (event) => {
                                          switch (event._tag) {
                                            case "RequestedOpen":
                                              return CustomizeMsg.SetOpenSelect({ item: itemId });
                                            case "RequestedClose":
                                              return CustomizeMsg.SetOpenSelect({ item: null });
                                            case "Picked":
                                              return CustomizeMsg.SetItemVisibility({
                                                item: itemId,
                                                visible: event.value !== "hide",
                                              });
                                            default:
                                              return undefined;
                                          }
                                        },
                                        view: (select) =>
                                          h.div.class("inline-flex").children(
                                            SelectTrigger(h, select, {
                                              label: t("nav.visibilityFor", { item: label }),
                                              class:
                                                "min-w-[104px] bg-transparent text-ink-secondary hover:bg-surface-active",
                                            }),
                                            select.mounted
                                              ? SelectPositioner(h, select).children(
                                                  SelectPopup(h, select, {
                                                    label: t("nav.visibilityFor", { item: label }),
                                                  }).children(
                                                    SelectItem(h, select, {
                                                      value: "show",
                                                      label: t("nav.alwaysShow"),
                                                    }),
                                                    SelectItem(h, select, {
                                                      value: "hide",
                                                      label: t("nav.hideFromSidebar"),
                                                    }),
                                                  ),
                                                )
                                              : undefined,
                                          ),
                                      }),
                                    ),
                                  );
                              })),
                        ),
                    );
                }),
              ),
              // Footer
              DialogFooter(h, {
                class: "mt-0 justify-between border-t-[0.5px] border-hairline px-5 py-3",
              }).children(
                Button(h, {
                  variant: "ghost",
                  size: "sm",
                  props: { disabled: isDefault },
                  onPress: CustomizeMsg.ResetDefaults(),
                }).children(icon(h, RotateCcw, { class: "size-3" }), t("nav.resetSidebarDefaults")),
                Button(h, {
                  variant: "pill-active",
                  size: "pill",
                  onPress: CustomizeMsg.Closed(),
                }).children(t("common.done")),
              ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
