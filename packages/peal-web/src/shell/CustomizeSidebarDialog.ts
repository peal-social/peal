import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ArrowDown, ArrowUp, GripVertical, RotateCcw, X } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import {
  isDefaultSidebarConfig,
  moveSidebarGroupTo,
  moveSidebarItemTo,
  sectionSpecById,
  setSidebarItemVisible,
  SidebarGroupIdSchema,
  sidebarGroupLabelKey,
  SidebarSectionIdSchema,
  stepSidebarGroup,
  stepSidebarItem,
  type SidebarGroupId,
  type SidebarSectionId,
} from "#shell/sections";
import { Button } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Select, SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";

const ITEM_DRAG_MIME = "application/x-peal-sidebar-item";
const GROUP_DRAG_MIME = "application/x-peal-sidebar-group";

const decodeSectionId = (raw: string | undefined): SidebarSectionId | null =>
  Option.getOrNull(Schema.decodeUnknownOption(SidebarSectionIdSchema)(raw));

const decodeGroupId = (raw: string | undefined): SidebarGroupId | null =>
  Option.getOrNull(Schema.decodeUnknownOption(SidebarGroupIdSchema)(raw));

const CustomizeMsg = UiSchema.TaggedEnum({
  Closed: {},
  SyncedDialogOpen: { open: Schema.Boolean },
  SteppedGroup: { group: SidebarGroupIdSchema, delta: Schema.Literals([-1, 1]) },
  DroppedGroupOnGroup: {
    draggedGroup: SidebarGroupIdSchema,
    targetGroup: SidebarGroupIdSchema,
  },
  SteppedItem: { item: SidebarSectionIdSchema, delta: Schema.Literals([-1, 1]) },
  DroppedItemOnItem: {
    item: SidebarSectionIdSchema,
    targetGroup: SidebarGroupIdSchema,
    targetIndex: Schema.Finite,
  },
  DroppedItemOnGroup: {
    item: SidebarSectionIdSchema,
    targetGroup: SidebarGroupIdSchema,
    targetIndex: Schema.Finite,
  },
  SetItemVisibility: {
    item: SidebarSectionIdSchema,
    visible: Schema.Boolean,
  },
  SetOpenSelect: {
    item: SidebarSectionIdSchema,
    open: Schema.Boolean,
  },
  StartedDragItem: { item: SidebarSectionIdSchema },
  StartedDragGroup: { group: SidebarGroupIdSchema },
  EndedDrag: {},
  EnteredDragOverItem: { item: SidebarSectionIdSchema },
  LeftDragOverItem: { item: SidebarSectionIdSchema },
  EnteredDragOverGroup: { group: SidebarGroupIdSchema },
  LeftDragOverGroup: { group: SidebarGroupIdSchema },
  ResetDefaults: {},
});

const CustomizeModel = Schema.Struct({
  openSelectItem: Schema.NullOr(SidebarSectionIdSchema),
  draggingItem: Schema.NullOr(SidebarSectionIdSchema),
  draggingGroup: Schema.NullOr(SidebarGroupIdSchema),
  dragOverItem: Schema.NullOr(SidebarSectionIdSchema),
  dragOverGroup: Schema.NullOr(SidebarGroupIdSchema),
});

const EMPTY_EPHEMERAL = {
  openSelectItem: null,
  draggingItem: null,
  draggingGroup: null,
  dragOverItem: null,
  dragOverGroup: null,
} as const;

const groupLabel = (group: SidebarGroupId): string => t(sidebarGroupLabelKey(group));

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
  reads: {
    shell: {
      provider: ShellUiProvider,
      onChange: (shell) => CustomizeMsg.SyncedDialogOpen({ open: shell.customizeSidebarOpen }),
    },
  },
}).make({
  init: () => ({ ...EMPTY_EPHEMERAL }),
  update: {
    Closed: ($) =>
      $.evolve(EMPTY_EPHEMERAL).send(ShellUiProvider, ShellUiMessage.CloseCustomizeSidebar()),

    SyncedDialogOpen: ($, { open }) => {
      if (
        open ||
        ($.model.openSelectItem === null &&
          $.model.draggingItem === null &&
          $.model.draggingGroup === null &&
          $.model.dragOverItem === null &&
          $.model.dragOverGroup === null)
      ) {
        return $.model;
      }
      return $.evolve(EMPTY_EPHEMERAL);
    },

    SteppedGroup: ($, { group, delta }) =>
      $.evolve(EMPTY_EPHEMERAL).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: stepSidebarGroup($.reads.shell.sidebarConfig, group, delta),
        }),
      ),

    DroppedGroupOnGroup: ($, { draggedGroup, targetGroup }) =>
      $.evolve(EMPTY_EPHEMERAL).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: moveSidebarGroupTo($.reads.shell.sidebarConfig, draggedGroup, targetGroup),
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
      $.evolve(EMPTY_EPHEMERAL).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: moveSidebarItemTo($.reads.shell.sidebarConfig, item, targetGroup, targetIndex),
        }),
      ),

    DroppedItemOnGroup: ($, { item, targetGroup, targetIndex }) =>
      $.evolve(EMPTY_EPHEMERAL).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: moveSidebarItemTo($.reads.shell.sidebarConfig, item, targetGroup, targetIndex),
        }),
      ),

    SetItemVisibility: ($, { item, visible }) =>
      $.evolve({ openSelectItem: null }).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: setSidebarItemVisible($.reads.shell.sidebarConfig, item, visible),
        }),
      ),

    SetOpenSelect: ($, { item, open }) => {
      if (open) {
        return $.model.openSelectItem === item ? $.model : $.evolve({ openSelectItem: item });
      }
      return $.model.openSelectItem === item ? $.evolve({ openSelectItem: null }) : $.model;
    },

    StartedDragItem: ($, { item }) =>
      $.evolve({
        openSelectItem: null,
        draggingItem: item,
        draggingGroup: null,
        dragOverItem: null,
        dragOverGroup: null,
      }),

    StartedDragGroup: ($, { group }) =>
      $.evolve({
        openSelectItem: null,
        draggingItem: null,
        draggingGroup: group,
        dragOverItem: null,
        dragOverGroup: null,
      }),

    EndedDrag: ($) =>
      $.model.draggingItem === null &&
      $.model.draggingGroup === null &&
      $.model.dragOverItem === null &&
      $.model.dragOverGroup === null
        ? $.model
        : $.evolve({
            draggingItem: null,
            draggingGroup: null,
            dragOverItem: null,
            dragOverGroup: null,
          }),

    EnteredDragOverItem: ($, { item }) => {
      if ($.model.draggingItem === item) {
        return $.model.dragOverItem === null && $.model.dragOverGroup === null
          ? $.model
          : $.evolve({ dragOverItem: null, dragOverGroup: null });
      }
      return $.model.dragOverItem === item && $.model.dragOverGroup === null
        ? $.model
        : $.evolve({ dragOverItem: item, dragOverGroup: null });
    },

    LeftDragOverItem: ($, { item }) =>
      $.model.dragOverItem === item ? $.evolve({ dragOverItem: null }) : $.model,

    EnteredDragOverGroup: ($, { group }) => {
      if ($.model.draggingGroup === group) {
        return $.model.dragOverItem === null && $.model.dragOverGroup === null
          ? $.model
          : $.evolve({ dragOverItem: null, dragOverGroup: null });
      }
      return $.model.dragOverGroup === group && $.model.dragOverItem === null
        ? $.model
        : $.evolve({ dragOverItem: null, dragOverGroup: group });
    },

    LeftDragOverGroup: ($, { group }) =>
      $.model.dragOverGroup === group ? $.evolve({ dragOverGroup: null }) : $.model,

    ResetDefaults: ($) =>
      $.evolve(EMPTY_EPHEMERAL).send(ShellUiProvider, ShellUiMessage.ResetSidebarConfig()),
  },
  view: (h, model) => {
    const { customizeSidebarOpen, sidebarConfig } = h.reads.shell;
    const hiddenSet = new Set<SidebarSectionId>(sidebarConfig.hidden);
    const totalVisible =
      sidebarConfig.overview.length +
      sidebarConfig.content.length +
      sidebarConfig.growth.length -
      hiddenSet.size;
    const lastGroupIdx = sidebarConfig.groupOrder.length - 1;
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
        DialogPortal(h, dialog)?.children(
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
                  const isGroupDragOver =
                    model.dragOverGroup === groupId && model.draggingGroup !== groupId;

                  return h.section
                    .key(`customize-group-${groupId}`)
                    .attr("aria-label", heading)
                    .class("flex flex-col gap-2")
                    .dropTarget({ accepts: [GROUP_DRAG_MIME], dropEffect: "move" })
                    .on("dragenter", CustomizeMsg.EnteredDragOverGroup({ group: groupId }))
                    .on("dragleave", CustomizeMsg.LeftDragOverGroup({ group: groupId }))
                    .on("drop", ({ data }) => {
                      const draggedGroup = decodeGroupId(data[GROUP_DRAG_MIME]);
                      return draggedGroup !== null && draggedGroup !== groupId
                        ? CustomizeMsg.DroppedGroupOnGroup({
                            draggedGroup,
                            targetGroup: groupId,
                          })
                        : CustomizeMsg.EndedDrag();
                    })
                    .children(
                      // Section heading + drag/reorder control for Personal <-> Workspace order
                      h.div
                        .class(
                          cn(
                            "rounded-control flex items-center justify-between gap-2 px-1 py-0.5 select-none",
                            isGroupDragOver && "bg-brand-soft/60",
                          ),
                        )
                        .draggable({ [GROUP_DRAG_MIME]: groupId }, { effectAllowed: "move" })
                        .on("dragstart", CustomizeMsg.StartedDragGroup({ group: groupId }))
                        .on("dragend", CustomizeMsg.EndedDrag())
                        .dropTarget({ accepts: [ITEM_DRAG_MIME], dropEffect: "move" })
                        .on("dragenter", CustomizeMsg.EnteredDragOverGroup({ group: groupId }))
                        .on("dragleave", CustomizeMsg.LeftDragOverGroup({ group: groupId }))
                        .on("drop", ({ data }) => {
                          const draggedItem = decodeSectionId(data[ITEM_DRAG_MIME]);
                          return draggedItem !== null
                            ? CustomizeMsg.DroppedItemOnGroup({
                                item: draggedItem,
                                targetGroup: groupId,
                                targetIndex: 0,
                              })
                            : CustomizeMsg.EndedDrag();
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
                          h.div.class("flex items-center gap-0.5").children(
                            Button(h, {
                              variant: "pill-ghost",
                              size: "icon-xs",
                              props: { disabled: groupIdx === 0 },
                              onPress: CustomizeMsg.SteppedGroup({ group: groupId, delta: -1 }),
                            })
                              .attr("aria-label", t("nav.moveSectionUp", { section: heading }))
                              .children(icon(h, ArrowUp, { class: "size-3" })),
                            Button(h, {
                              variant: "pill-ghost",
                              size: "icon-xs",
                              props: { disabled: groupIdx === lastGroupIdx },
                              onPress: CustomizeMsg.SteppedGroup({ group: groupId, delta: 1 }),
                            })
                              .attr("aria-label", t("nav.moveSectionDown", { section: heading }))
                              .children(icon(h, ArrowDown, { class: "size-3" })),
                          ),
                        ),
                      // Section items card
                      h.div
                        .class(
                          cn(
                            "rounded-control border-hairline bg-surface-subtle overflow-hidden border-[0.5px] " +
                              "divide-hairline divide-y-[0.5px]",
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
                                    CustomizeMsg.EnteredDragOverGroup({ group: groupId }),
                                  )
                                  .on(
                                    "dragleave",
                                    CustomizeMsg.LeftDragOverGroup({ group: groupId }),
                                  )
                                  .on("drop", ({ data }) => {
                                    const draggedItem = decodeSectionId(data[ITEM_DRAG_MIME]);
                                    return draggedItem === null
                                      ? CustomizeMsg.EndedDrag()
                                      : CustomizeMsg.DroppedItemOnGroup({
                                          item: draggedItem,
                                          targetGroup: groupId,
                                          targetIndex: 0,
                                        });
                                  })
                                  .children(t("nav.emptySectionDrop")),
                              ]
                            : items.map((itemId, itemIdx) => {
                                const spec = sectionSpecById[itemId];
                                const label = t(spec.labelKey);
                                const isVisible = !hiddenSet.has(itemId);
                                const cannotHide = isVisible && totalVisible <= 1;
                                const isRowDragOver =
                                  model.dragOverItem === itemId && model.draggingItem !== itemId;
                                const cannotMoveUp = groupIdx === 0 && itemIdx === 0;
                                const cannotMoveDown =
                                  groupIdx === lastGroupIdx && itemIdx === items.length - 1;

                                return h.div
                                  .key(`customize-item-${itemId}`)
                                  .class(
                                    cn(
                                      "flex h-10 items-center justify-between gap-2 px-3 " +
                                        "transition-[background-color,border-color] duration-120 select-none",
                                      isRowDragOver && "bg-brand-soft/60",
                                    ),
                                  )
                                  .draggable(
                                    { [ITEM_DRAG_MIME]: itemId },
                                    { effectAllowed: "move" },
                                  )
                                  .on("dragstart", CustomizeMsg.StartedDragItem({ item: itemId }))
                                  .on("dragend", CustomizeMsg.EndedDrag())
                                  .dropTarget({ accepts: [ITEM_DRAG_MIME], dropEffect: "move" })
                                  .on(
                                    "dragenter",
                                    CustomizeMsg.EnteredDragOverItem({ item: itemId }),
                                  )
                                  .on("dragleave", CustomizeMsg.LeftDragOverItem({ item: itemId }))
                                  .on("drop", ({ data }) => {
                                    const draggedItem = decodeSectionId(data[ITEM_DRAG_MIME]);
                                    if (draggedItem === null || draggedItem === itemId) {
                                      return CustomizeMsg.EndedDrag();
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
                                        .class(
                                          cn(
                                            "truncate text-[13px] font-[450]",
                                            isVisible ? "text-ink-primary" : "text-ink-tertiary",
                                          ),
                                        )
                                        .children(label),
                                    ),
                                    h.div.class("flex shrink-0 items-center gap-1").children(
                                      Button(h, {
                                        variant: "pill-ghost",
                                        size: "icon-xs",
                                        props: { disabled: cannotMoveUp },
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
                                        props: { disabled: cannotMoveDown },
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
                                          alignItemWithTrigger: false,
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
                                        onEmit: {
                                          RequestedOpen: () =>
                                            CustomizeMsg.SetOpenSelect({
                                              item: itemId,
                                              open: true,
                                            }),
                                          RequestedClose: () =>
                                            CustomizeMsg.SetOpenSelect({
                                              item: itemId,
                                              open: false,
                                            }),
                                          Picked: ({ value }) =>
                                            CustomizeMsg.SetItemVisibility({
                                              item: itemId,
                                              visible: value !== "hide",
                                            }),
                                          Settled: () => undefined,
                                        },
                                        view: (select) =>
                                          h.div.class("inline-flex").children(
                                            SelectTrigger(h, select, {
                                              variant: "ghost",
                                              label: t("nav.visibilityFor", { item: label }),
                                              class: "min-w-[104px]",
                                            }),
                                            select.mounted &&
                                              SelectPositioner(h, select).children(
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
                                              ),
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
                  variant: "pill",
                  size: "pill",
                  class: "text-ink-primary",
                  onPress: CustomizeMsg.Closed(),
                }).children(t("common.done")),
              ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
