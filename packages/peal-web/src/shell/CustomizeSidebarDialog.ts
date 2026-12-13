import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { GripVertical, RotateCcw, X } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import {
  isDefaultSidebarConfig,
  moveSidebarItemInGroup,
  sectionSpecById,
  setSidebarItemVisible,
  SidebarGroupIdSchema,
  sidebarGroupLabelKey,
  SidebarSectionIdSchema,
  stepSidebarItemInGroup,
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

const itemDragMime = (group: SidebarGroupId): string => `application/x-peal-sidebar-${group}`;

const decodeSectionId = (raw: string | undefined): SidebarSectionId | null =>
  Option.getOrNull(Schema.decodeUnknownOption(SidebarSectionIdSchema)(raw));

const CustomizeMsg = UiSchema.TaggedEnum({
  Closed: {},
  SyncedDialogOpen: { open: Schema.Boolean },
  SteppedItem: { item: SidebarSectionIdSchema, delta: Schema.Literals([-1, 1]) },
  DroppedItemOnItem: {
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
  StartedDragItem: { item: SidebarSectionIdSchema, group: SidebarGroupIdSchema },
  EndedDrag: {},
  EnteredDragOverItem: { item: SidebarSectionIdSchema, group: SidebarGroupIdSchema },
  LeftDragOverItem: { item: SidebarSectionIdSchema },
  ResetDefaults: {},
});

const CustomizeModel = Schema.Struct({
  openSelectItem: Schema.NullOr(SidebarSectionIdSchema),
  draggingItem: Schema.NullOr(SidebarSectionIdSchema),
  draggingGroup: Schema.NullOr(SidebarGroupIdSchema),
  dragOverItem: Schema.NullOr(SidebarSectionIdSchema),
});

const EMPTY_EPHEMERAL = {
  openSelectItem: null,
  draggingItem: null,
  draggingGroup: null,
  dragOverItem: null,
} as const;

/**
 * Isolated sibling dialog allowing users to reorder destinations within each
 * category (via drag-and-drop or ArrowUp/ArrowDown on a focused row) and toggle
 * item visibility ("Always show" / "Don't show") without re-rendering `<main>`.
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
          $.model.dragOverItem === null)
      ) {
        return $.model;
      }
      return $.evolve(EMPTY_EPHEMERAL);
    },

    SteppedItem: ($, { item, delta }) =>
      $.evolve({ openSelectItem: null }).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: stepSidebarItemInGroup($.reads.shell.sidebarConfig, item, delta),
        }),
      ),

    DroppedItemOnItem: ($, { item, targetGroup, targetIndex }) =>
      $.evolve(EMPTY_EPHEMERAL).send(
        ShellUiProvider,
        ShellUiMessage.UpdateSidebarConfig({
          config: moveSidebarItemInGroup(
            $.reads.shell.sidebarConfig,
            item,
            targetGroup,
            targetIndex,
          ),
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

    StartedDragItem: ($, { item, group }) =>
      $.evolve({
        openSelectItem: null,
        draggingItem: item,
        draggingGroup: group,
        dragOverItem: null,
      }),

    EndedDrag: ($) =>
      $.model.draggingItem === null &&
      $.model.draggingGroup === null &&
      $.model.dragOverItem === null
        ? $.model
        : $.evolve({
            draggingItem: null,
            draggingGroup: null,
            dragOverItem: null,
          }),

    EnteredDragOverItem: ($, { item, group }) => {
      if ($.model.draggingGroup !== group || $.model.draggingItem === item) {
        return $.model.dragOverItem === null ? $.model : $.evolve({ dragOverItem: null });
      }
      return $.model.dragOverItem === item ? $.model : $.evolve({ dragOverItem: item });
    },

    LeftDragOverItem: ($, { item }) =>
      $.model.dragOverItem === item ? $.evolve({ dragOverItem: null }) : $.model,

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
              h.div.class("flex max-h-[68dvh] flex-col gap-5 overflow-y-auto px-5 py-4").children(
                ...sidebarConfig.groupOrder.map((groupId) => {
                  const items = sidebarConfig[groupId];
                  const heading = t(sidebarGroupLabelKey(groupId));
                  const mime = itemDragMime(groupId);
                  const canReorder = items.length > 1;

                  return h.section
                    .key(`customize-group-${groupId}`)
                    .attr("aria-label", heading)
                    .class("flex flex-col gap-2")
                    .children(
                      h.h3
                        .class("m-0 px-1 text-xs font-medium text-ink-secondary select-none")
                        .children(heading),
                      h.div
                        .class(
                          "rounded-control border-hairline bg-surface-subtle overflow-hidden border-[0.5px] " +
                            "divide-hairline divide-y-[0.5px]",
                        )
                        .children(
                          ...items.map((itemId, itemIdx) => {
                            const spec = sectionSpecById[itemId];
                            const label = t(spec.labelKey);
                            const isVisible = !hiddenSet.has(itemId);
                            const cannotHide = isVisible && totalVisible <= 1;
                            const isRowDragOver =
                              model.dragOverItem === itemId &&
                              model.draggingItem !== itemId &&
                              model.draggingGroup === groupId;

                            const rowBase = h.div
                              .key(`customize-item-${itemId}`)
                              .attr("tabindex", canReorder ? "0" : undefined)
                              .class(
                                cn(
                                  "flex h-10 items-center justify-between gap-2 px-3 outline-none " +
                                    "transition-[background-color,border-color] duration-120 select-none " +
                                    "focus-visible:bg-surface-active/60",
                                  isRowDragOver && "bg-brand-soft/60",
                                ),
                              )
                              .on("keydown", (event) => {
                                if (!canReorder) return undefined;
                                if (event.key === "ArrowUp" && itemIdx > 0) {
                                  return CustomizeMsg.SteppedItem({ item: itemId, delta: -1 });
                                }
                                if (event.key === "ArrowDown" && itemIdx < items.length - 1) {
                                  return CustomizeMsg.SteppedItem({ item: itemId, delta: 1 });
                                }
                                return undefined;
                              });

                            const rowInteractive = canReorder
                              ? rowBase
                                  .draggable({ [mime]: itemId }, { effectAllowed: "move" })
                                  .on(
                                    "dragstart",
                                    CustomizeMsg.StartedDragItem({ item: itemId, group: groupId }),
                                  )
                                  .on("dragend", CustomizeMsg.EndedDrag())
                                  .dropTarget({ accepts: [mime], dropEffect: "move" })
                                  .on(
                                    "dragenter",
                                    CustomizeMsg.EnteredDragOverItem({
                                      item: itemId,
                                      group: groupId,
                                    }),
                                  )
                                  .on("dragleave", CustomizeMsg.LeftDragOverItem({ item: itemId }))
                                  .on("drop", ({ data }) => {
                                    const draggedItem = decodeSectionId(data[mime]);
                                    if (draggedItem === null || draggedItem === itemId) {
                                      return CustomizeMsg.EndedDrag();
                                    }
                                    return CustomizeMsg.DroppedItemOnItem({
                                      item: draggedItem,
                                      targetGroup: groupId,
                                      targetIndex: itemIdx,
                                    });
                                  })
                              : rowBase;

                            return rowInteractive.children(
                              h.div.class("flex min-w-0 items-center gap-2").children(
                                canReorder &&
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
                                  h.div.class("inline-flex shrink-0").children(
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
                            );
                          }),
                        ),
                    );
                }),
              ),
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
