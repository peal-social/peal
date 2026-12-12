import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Checkbox, Dialog, Drawer, Menu, Popover, Tooltip } from "effect/ui/kit";
import { Story, TestHost } from "effect/ui/testing";
import { PersistTheme } from "../src/lib/theme.ts";
import { ThemeMessage, ThemeProvider } from "../src/shell/providers.ts";
import { Avatar, initialsOf } from "../src/ui/avatar.ts";
import { Button } from "../src/ui/button.ts";
import { CheckboxRoot } from "../src/ui/checkbox.ts";
import {
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogTitle,
  DialogViewport,
} from "../src/ui/dialog.ts";
import { DrawerBackdrop, DrawerPopup, DrawerTitle, DrawerViewport } from "../src/ui/drawer.ts";
import { Input } from "../src/ui/input.ts";
import { MenuItem, MenuPopup, MenuPositioner, MenuTrigger } from "../src/ui/menu.ts";
import {
  PopoverDescription,
  PopoverPopup,
  PopoverPositioner,
  PopoverTitle,
} from "../src/ui/popover.ts";
import { Separator } from "../src/ui/separator.ts";
import { Switch } from "../src/ui/switch.ts";
import { TooltipPopup, TooltipPositioner } from "../src/ui/tooltip.ts";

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
        onEmit: (event) => {
          switch (event._tag) {
            case "RequestedOpen":
              return OverlayHarnessMessage.SetMenuOpen({ open: true });
            case "RequestedClose":
              return OverlayHarnessMessage.SetMenuOpen({ open: false });
            case "Picked":
              return OverlayHarnessMessage.SelectedMenuItem({
                value: event.value,
              });
            default:
              return undefined;
          }
        },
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
});
