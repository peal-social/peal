import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { PersistTheme } from "../src/lib/theme.ts";
import { ThemeMessage, ThemeProvider } from "../src/shell/providers.ts";
import { Avatar, initialsOf } from "../src/ui/avatar.ts";
import { Button } from "../src/ui/button.ts";
import { Checkbox, CheckboxRoot } from "../src/ui/checkbox.ts";
import {
  Dialog,
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogTitle,
  DialogViewport,
} from "../src/ui/dialog.ts";
import {
  Drawer,
  DrawerBackdrop,
  DrawerPopup,
  DrawerTitle,
  DrawerViewport,
} from "../src/ui/drawer.ts";
import { Input } from "../src/ui/input.ts";
import { Menu, MenuItem, MenuPopup, MenuPositioner, MenuTrigger } from "../src/ui/menu.ts";
import {
  Popover,
  PopoverDescription,
  PopoverPopup,
  PopoverPortal,
  PopoverPositioner,
  PopoverTitle,
} from "../src/ui/popover.ts";
import { Separator } from "../src/ui/separator.ts";
import { Switch } from "../src/ui/switch.ts";
import {
  PopoverTriggerTooltip,
  Tooltip,
  resetSuppressedTooltipSub,
  TooltipButton,
  TooltipPopup,
  TooltipPositioner,
} from "../src/ui/tooltip.ts";

const ControlsHarnessMessage = UiSchema.TaggedEnum({
  SelectedTab: { tab: Schema.Literals(["all", "scheduled"]) },
  SetPopoverOpen: { open: Schema.Boolean },
  ToggledSwitch: { checked: Schema.Boolean },
  ToggledCheckbox: { checked: Schema.Boolean },
  UpdatedInput: { value: Schema.String },
});

const ControlsHarness = Html.component({
  name: "ControlsHarness",
  model: Schema.Struct({
    tab: Schema.Literals(["all", "scheduled"]),
    popoverOpen: Schema.Boolean,
    compact: Schema.Boolean,
    checked: Schema.Boolean,
    query: Schema.String,
  }),
  message: ControlsHarnessMessage,
}).make({
  init: () => ({
    tab: "all",
    popoverOpen: false,
    compact: false,
    checked: false,
    query: "",
  }),
  update: {
    SelectedTab: ($, { tab }) => $.evolve({ tab }),

    SetPopoverOpen: ($, { open }) => $.evolve({ popoverOpen: open }),

    ToggledSwitch: ($, { checked }) => $.evolve({ compact: checked }),

    ToggledCheckbox: ($, { checked }) => $.evolve({ checked }),

    UpdatedInput: ($, { value }) => $.evolve({ query: value }),
  },
  view: (h, model) =>
    h.div.children(
      Button(h, {
        variant: model.tab === "all" ? "pill-active" : "pill",
        onPress: ControlsHarnessMessage.SelectedTab({ tab: "all" }),
      })
        .attr("aria-pressed", model.tab === "all" ? "true" : "false")
        .children("All posts"),
      Button(h, {
        variant: model.tab === "scheduled" ? "pill-active" : "pill",
        onPress: ControlsHarnessMessage.SelectedTab({ tab: "scheduled" }),
      })
        .attr("aria-pressed", model.tab === "scheduled" ? "true" : "false")
        .children("Scheduled"),
      Popover(h, {
        key: "pop",
        props: { open: model.popoverOpen },
        onEmit: {
          RequestedOpen: () => ControlsHarnessMessage.SetPopoverOpen({ open: true }),
          RequestedClose: () => ControlsHarnessMessage.SetPopoverOpen({ open: false }),
          Settled: () => undefined,
        },
        view: (popover) =>
          h.div.children(
            popover
              .trigger({
                element: Button(h, { variant: "pill" }).attr("aria-label", "Display"),
              })
              .children("Display"),
            popover.portal(h.div)?.children(
              PopoverPositioner(h, popover).children(
                PopoverPopup(h, popover, { size: "display" }).children(
                  PopoverTitle(h, popover).children("Display"),
                  PopoverDescription(h, popover).children("Density options"),
                  Switch(h, {
                    label: "Compact rows",
                    props: { checked: model.compact },
                    onToggle: ({ checked }) => ControlsHarnessMessage.ToggledSwitch({ checked }),
                  }),
                ),
              ),
            ),
          ),
      }),
      Checkbox(h, {
        key: "cb",
        props: { checked: model.checked },
        onEmit: {
          Toggled: ({ checked }) => ControlsHarnessMessage.ToggledCheckbox({ checked }),
        },
        view: (cb) => CheckboxRoot(h, cb, { label: "Select post PEAL-104" }),
      }),
      Input(h, {
        props: { value: model.query },
        onUpdate: ({ value }) => ControlsHarnessMessage.UpdatedInput({ value }),
      }).attrs({ "aria-label": "Filter posts", placeholder: "Filter posts…" }),
    ),
});

const OverlayHarnessMessage = UiSchema.TaggedEnum({
  SetDialogOpen: { open: Schema.Boolean },
  SetDrawerOpen: { open: Schema.Boolean },
  SetMenuOpen: { open: Schema.Boolean },
  SelectedMenuItem: { value: Schema.String },
});

const OverlayHarness = Html.component({
  name: "OverlayHarness",
  model: Schema.Struct({
    dialogOpen: Schema.Boolean,
    drawerOpen: Schema.Boolean,
    menuOpen: Schema.Boolean,
    lastAction: Schema.String,
  }),
  message: OverlayHarnessMessage,
}).make({
  init: () => ({
    dialogOpen: false,
    drawerOpen: false,
    menuOpen: false,
    lastAction: "",
  }),
  update: {
    SetDialogOpen: ($, { open }) => $.evolve({ dialogOpen: open }),

    SetDrawerOpen: ($, { open }) => $.evolve({ drawerOpen: open }),

    SetMenuOpen: ($, { open }) => $.evolve({ menuOpen: open }),

    SelectedMenuItem: ($, { value }) => $.evolve({ lastAction: value, menuOpen: false }),
  },
  view: (h, model) =>
    h.div.children(
      Avatar(h, { key: "av", name: "Alex Martin" }),
      Separator(h),
      Dialog(h, {
        key: "dlg",
        props: { open: model.dialogOpen },
        onEmit: {
          RequestedOpen: () => OverlayHarnessMessage.SetDialogOpen({ open: true }),
          RequestedClose: () => OverlayHarnessMessage.SetDialogOpen({ open: false }),
          Settled: () => undefined,
        },
        view: (dialog) =>
          h.div.children(
            dialog.trigger(Button(h, { variant: "outline" })).children("Open dialog"),
            dialog
              .portal(h.div)
              ?.children(
                DialogBackdrop(h, dialog),
                DialogViewport(h, dialog).children(
                  DialogPopup(h, dialog).children(
                    DialogTitle(h, dialog).children("Confirm publish"),
                    DialogDescription(h, dialog).children("Schedule this post immediately."),
                    DialogFooter(h).children(
                      dialog.close(Button(h, { variant: "ghost" })).children("Dismiss"),
                    ),
                  ),
                ),
              ),
          ),
      }),
      Drawer(h, {
        key: "drw",
        props: { open: model.drawerOpen, swipeDirection: "right" },
        onEmit: {
          RequestedOpen: () => OverlayHarnessMessage.SetDrawerOpen({ open: true }),
          RequestedClose: () => OverlayHarnessMessage.SetDrawerOpen({ open: false }),
          Snapped: () => undefined,
          Settled: () => undefined,
        },
        view: (drawer) =>
          h.div.children(
            drawer.trigger(Button(h, { variant: "outline" })).children("Open drawer"),
            drawer
              .portal(h.div)
              ?.children(
                DrawerBackdrop(h, drawer),
                DrawerViewport(h, drawer, { side: "right" }).children(
                  DrawerPopup(h, drawer, { side: "right" }).children(
                    DrawerTitle(h, drawer).children("Inspector"),
                    drawer.close(Button(h, { variant: "ghost" })).children("Close drawer"),
                  ),
                ),
              ),
          ),
      }),
      Menu(h, {
        key: "mnu",
        props: {
          open: model.menuOpen,
          items: [
            { value: "duplicate", label: "Duplicate" },
            { value: "delete", label: "Delete" },
          ],
        },
        onEmit: (event) =>
          Match.value(event).pipe(
            Match.tag("RequestedOpen", () => OverlayHarnessMessage.SetMenuOpen({ open: true })),
            Match.tag("RequestedClose", () => OverlayHarnessMessage.SetMenuOpen({ open: false })),
            Match.tag("Picked", ({ value }) => OverlayHarnessMessage.SelectedMenuItem({ value })),
            Match.orElse(() => undefined),
          ),
        view: (menu) =>
          h.div.children(
            MenuTrigger(h, menu).children("Actions"),
            MenuPositioner(h, menu).children(
              MenuPopup(h, menu).children(
                MenuItem(h, menu, { value: "duplicate" }).children("Duplicate"),
                MenuItem(h, menu, {
                  value: "delete",
                  variant: "destructive",
                }).children("Delete"),
              ),
            ),
          ),
      }),
      Tooltip(h, {
        key: "tip",
        props: { open: false },
        view: (tooltip) =>
          h.div.children(
            tooltip.trigger(Button(h, { variant: "ghost" })).children("Help"),
            TooltipPositioner(h, tooltip).children(
              TooltipPopup(h, tooltip).children("Keyboard shortcuts"),
            ),
          ),
      }),
      h.output.attr("aria-label", "Last action").children(model.lastAction),
    ),
});

describe("peal-web UI primitives", () => {
  it("computes deterministic avatar initials", () => {
    expect(initialsOf("Alex Martin")).toBe("AM");
    expect(initialsOf("claire@peal.social")).toBe("CP");
    expect(initialsOf("Peal")).toBe("PE");
    expect(initialsOf("   ")).toBe("?");
  });

  it.effect("drives Button tabs, Popover, Switch, Checkbox, and Input via HtmlPlay", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ControlsHarness, {});

      const allTab = HtmlLocator.role("button", { name: "All posts" });
      const scheduledTab = HtmlLocator.role("button", { name: "Scheduled" });
      const displayTrigger = HtmlLocator.role("button", { name: "Display" });
      const compactSwitch = HtmlLocator.role("switch", {
        name: "Compact rows",
      });
      const rowCheckbox = HtmlLocator.role("checkbox", {
        name: "Select post PEAL-104",
      });
      const filterInput = HtmlLocator.role("textbox", {
        name: "Filter posts",
      });

      yield* play.expect(allTab).toHaveAttribute("aria-pressed", "true");
      yield* play.click(scheduledTab);
      yield* play.expect(scheduledTab).toHaveAttribute("aria-pressed", "true");
      yield* play.click(displayTrigger);
      yield* play.expect(compactSwitch).toHaveAttribute("aria-checked", "false");
      yield* play.click(compactSwitch);
      yield* play.expect(compactSwitch).toHaveAttribute("aria-checked", "true");
      yield* play.click(rowCheckbox);
      yield* play.expect(rowCheckbox).toHaveAttribute("aria-checked", "true");
      yield* play.type(filterInput, "launch");
      yield* play.expect(filterInput).toHaveValue("launch");
    }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect("drives Dialog, Drawer, Menu, Avatar role, and Separator via HtmlPlay", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(OverlayHarness, {});

      const avatarImg = HtmlLocator.role("img", { name: "Alex Martin" });
      const separator = HtmlLocator.role("separator");
      const openDialog = HtmlLocator.role("button", { name: "Open dialog" });
      const dismissDialog = HtmlLocator.role("button", { name: "Dismiss" });
      const openDrawer = HtmlLocator.role("button", { name: "Open drawer" });
      const actionsMenu = HtmlLocator.role("button", { name: "Actions" });
      const duplicateItem = HtmlLocator.role("menuitem", {
        name: "Duplicate",
      });
      const lastAction = HtmlLocator.role("status", { name: "Last action" });

      yield* play.expect(avatarImg).toHaveText("AM");
      yield* play.expect(separator).toHaveAttribute("aria-orientation", "horizontal");
      yield* play.click(openDialog);
      yield* play
        .expect(HtmlLocator.role("heading", { name: "Confirm publish" }))
        .toHaveText("Confirm publish");
      yield* play.click(dismissDialog);
      yield* play.click(openDrawer);
      yield* play
        .expect(HtmlLocator.role("heading", { name: "Inspector" }))
        .toHaveText("Inspector");
      yield* play.click(HtmlLocator.role("button", { name: "Close drawer" }));
      yield* play.click(actionsMenu);
      yield* play.click(duplicateItem);
      yield* play.expect(lastAction).toHaveText("duplicate");
    }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect("toggles ThemeProvider and dispatches PersistTheme via Story", () =>
    Effect.gen(function* () {
      const story = yield* Story.make(ThemeProvider, {});
      const next = story.model.theme === "dark" ? "light" : "dark";
      story
        .send(ThemeMessage.Toggled())
        .expectExact(PersistTheme.make({ theme: next }).pipe(Command.asNoop))
        .resolve(PersistTheme, undefined);
      expect(story.model.theme).toBe(next);
    }),
  );

  it.effect(
    "forwards disabled on TooltipButton and clears suppressed tooltip state without resurrecting on re-enable or Popover external close",
    () =>
      Effect.gen(function* () {
        let presses = 0;

        const TipMsg = UiSchema.TaggedEnum({
          ToggleSuppressed: {},
          SetPopoverOpen: { open: Schema.Boolean },
          SetTipOpen: { open: Schema.Boolean },
          PressedAction: {},
        });

        const TipHarness = Html.component({
          name: "TooltipSuppressionHarness",
          model: Schema.Struct({
            suppressed: Schema.Boolean,
            popoverOpen: Schema.Boolean,
            tipOpen: Schema.Boolean,
          }),
          message: TipMsg,
        }).make({
          init: () => ({ suppressed: false, popoverOpen: false, tipOpen: false }),
          update: {
            ToggleSuppressed: ($) => $.evolve({ suppressed: (value) => !value }),

            SetPopoverOpen: ($, { open }) => $.evolve({ popoverOpen: open }),

            SetTipOpen: ($, { open }) =>
              $.model.tipOpen === open ? $.model : $.evolve({ tipOpen: open }),

            PressedAction: ($) => {
              presses += 1;
              return $.model;
            },
          },
          subscriptions: ({ model }) =>
            resetSuppressedTooltipSub(
              model.tipOpen,
              model.popoverOpen,
              TipMsg.SetTipOpen({ open: false }),
            ),
          view: (h, model) =>
            h.div.children(
              TooltipButton(h, {
                key: "disabled-btn",
                props: { label: "Disabled action", disabled: true },
                onEmit: { Pressed: () => TipMsg.PressedAction() },
                slots: { icon: h.span.children("X") },
              }),
              TooltipButton(h, {
                key: "suppressible-btn",
                props: {
                  label: "Suppressible action",
                  tooltipDisabled: model.suppressed,
                },
                onEmit: { Pressed: () => TipMsg.PressedAction() },
                slots: { icon: h.span.children("S") },
              }),
              PopoverTriggerTooltip(h, {
                key: "pop-tip",
                open: model.tipOpen,
                popoverOpen: model.popoverOpen,
                label: "Filter tooltip",
                keys: ["F"],
                onTipOpenChange: (open) => TipMsg.SetTipOpen({ open }),
                renderPopover: (tooltip) =>
                  Popover(h, {
                    key: "pop-tip-popover",
                    props: { open: model.popoverOpen, side: "bottom", align: "end" },
                    onEmit: {
                      RequestedOpen: () => TipMsg.SetPopoverOpen({ open: true }),
                      RequestedClose: () => TipMsg.SetPopoverOpen({ open: false }),
                      Settled: () => undefined,
                    },
                    view: (popover) =>
                      h.div.class("inline-flex").children(
                        popover
                          .trigger({
                            element: tooltip
                              .trigger(
                                h.button.attrs({ type: "button", "aria-label": "Filter trigger" }),
                              )
                              .id(h.id("pop-tip-trigger")),
                          })
                          .children("F"),
                        PopoverPortal(h, popover)?.children(
                          PopoverPositioner(h, popover).children(
                            PopoverPopup(h, popover).children("Filter body"),
                          ),
                        ),
                      ),
                  }),
              }),
              h.button
                .attrs({ type: "button" })
                .on("click", TipMsg.ToggleSuppressed())
                .children("Toggle suppress"),
              h.button
                .attrs({ type: "button" })
                .on("click", TipMsg.SetPopoverOpen({ open: !model.popoverOpen }))
                .children("Toggle external popover"),
            ),
        });

        const play = yield* HtmlPlay.make(TipHarness, {});

        // 1. disabled: true disables the actual button and blocks activation
        const disabledBtn = HtmlLocator.role("button", { name: "Disabled action" });
        yield* play.expect(disabledBtn).toHaveAttribute("disabled", "");
        yield* play.expect(disabledBtn).toBeDisabled();
        expect(presses).toBe(0);

        // 2. Hover suppressible TooltipButton -> tooltip opens -> suppress -> unsuppress -> stays closed
        const suppressibleBtn = HtmlLocator.role("button", { name: "Suppressible action" });
        yield* play.fire(suppressibleBtn, "pointerenter", { pointerType: "mouse" });
        yield* TestClock.adjust("400 millis");
        yield* play.expect(Locator.attr("data-open", "")).toHaveCount(2);

        yield* play.click(HtmlLocator.role("button", { name: "Toggle suppress" }));
        yield* play.expect(Locator.attr("data-open", "")).toHaveCount(0);
        yield* play.click(HtmlLocator.role("button", { name: "Toggle suppress" }));
        yield* play.expect(Locator.attr("data-open", "")).toHaveCount(0);

        // 3. Hover PopoverTriggerTooltip -> open popover via click -> trigger keeps stable id & aria-controls
        const filterBtn = HtmlLocator.role("button", { name: "Filter trigger" });
        yield* play.fire(filterBtn, "pointerenter", { pointerType: "mouse" });
        yield* TestClock.adjust("400 millis");
        yield* play.expect(Locator.attr("data-open", "")).toHaveCount(2);

        yield* play.click(filterBtn);
        yield* play.expect(filterBtn).toHaveAttribute("aria-expanded", "true");
        yield* play.expect(Locator.text("Filter body")).toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Toggle external popover" }));
        yield* play.expect(Locator.text("Filter body")).toHaveCount(0);
        yield* play.expect(Locator.attr("data-open", "")).toHaveCount(0);

        // 4. Hover PopoverTriggerTooltip -> open popover externally -> close externally -> tooltip does NOT resurrect
        yield* play.fire(filterBtn, "pointerenter", { pointerType: "mouse" });
        yield* TestClock.adjust("400 millis");
        yield* play.expect(Locator.attr("data-open", "")).toHaveCount(2);

        yield* play.click(HtmlLocator.role("button", { name: "Toggle external popover" }));
        yield* play.expect(Locator.text("Filter body")).toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Toggle external popover" }));
        yield* play.expect(Locator.text("Filter body")).toHaveCount(0);
        yield* play.expect(Locator.attr("data-open", "")).toHaveCount(0);
      }).pipe(Effect.provide(TestHost.layer())),
  );
});
