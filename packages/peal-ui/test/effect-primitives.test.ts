import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { uiBarChart, uiLineChart } from "../src/effect/chart.ts";
import { filterShortcutGroups, uiShortcutSheet } from "../src/effect/keyboard/shortcut-sheet.ts";
import {
  uiAccordion,
  uiAlertDialog,
  uiCalendar,
  uiCombobox,
  uiContextMenu,
  uiDatePicker,
  uiDialog,
  uiDrawer,
  uiDropdownMenu,
  uiPopover,
  uiSelect,
  uiTabs,
  uiTooltip,
  withTooltips,
} from "../src/effect/overlays.ts";
import {
  uiButton,
  uiCheckbox,
  uiFileDrop,
  uiForm,
  uiInput,
  uiRadioGroup,
  uiSlider,
  uiSwitch,
  uiThemeToggle,
  uiToolbar,
} from "../src/effect/primitives.ts";
import { withToasts } from "../src/effect/toast.ts";
import { uiDataGroup, uiDataList, uiDataRow } from "../src/effect/workspace/data-list.ts";
import { uiSidebarItem } from "../src/effect/workspace/sidebar.ts";

describe("peal-ui Effect UI primitives, overlays & widgets (HtmlPlay, Story.fromLog)", () => {
  const DialogMsg = UiSchema.TaggedEnum({
    Close: {},
    Open: {},
  });

  const DialogDemo = Html.component({
    message: DialogMsg,
    model: Schema.Struct({ open: Schema.Boolean }),
    name: "DialogDemo",
  }).make({
    init: () => ({ open: false }),
    update: {
      Close: ($) => $.evolve({ open: false }),
      Open: ($) => $.evolve({ open: true }),
    },
    view: (h, model) =>
      h.div.children(
        uiButton(h, {
          onPress: DialogMsg.Open(),
          variant: "brand",
        }).children("Open dialog"),
        uiDialog(h, {
          content: h.p.children("Dialog body"),
          description: "Configure workspace",
          key: "demo-dialog",
          onClose: () => DialogMsg.Close(),
          open: model.open,
          title: "Workspace settings",
        }),
      ),
  });

  it.effect("opens uiDialog on trigger press and dismisses via Close button", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DialogDemo, {});
      const openBtn = HtmlLocator.role("button", { name: "Open dialog" });
      const dialog = HtmlLocator.role("dialog", { name: "Workspace settings" });
      const closeBtn = HtmlLocator.role("button", { name: "Close" });

      yield* play.expect(dialog).toBeAbsent();
      yield* play.click(openBtn);
      yield* play.expect(dialog).toExist();
      yield* play.click(closeBtn);
      yield* play.expect(dialog).toBeAbsent();

      expect(Story.fromLog(DialogDemo, play.root.log()).divergence).toBeUndefined();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const AlertMsg = UiSchema.TaggedEnum({
    Cancel: {},
    Confirm: {},
    Open: {},
  });

  const AlertDemo = Html.component({
    message: AlertMsg,
    model: Schema.Struct({ confirmed: Schema.Boolean, open: Schema.Boolean }),
    name: "AlertDemo",
  }).make({
    init: () => ({ confirmed: false, open: false }),
    update: {
      Cancel: ($) => $.evolve({ open: false }),
      Confirm: ($) => $.evolve({ confirmed: true, open: false }),
      Open: ($) => $.evolve({ open: true }),
    },
    view: (h, model) =>
      h.div.children(
        uiButton(h, { onPress: AlertMsg.Open() }).children("Delete item"),
        model.confirmed && h.p.children("Deleted"),
        uiAlertDialog(h, {
          cancelLabel: "Keep item",
          confirmLabel: "Confirm delete",
          description: "This cannot be undone.",
          destructive: true,
          key: "alert-demo",
          onCancel: () => AlertMsg.Cancel(),
          onConfirm: () => AlertMsg.Confirm(),
          open: model.open,
          title: "Delete workspace?",
        }),
      ),
  });

  it.effect("uiAlertDialog cancels safely without confirming and confirms on explicit action", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AlertDemo, {});
      const alertDialog = HtmlLocator.role("alertdialog", { name: "Delete workspace?" });

      yield* play.click(HtmlLocator.role("button", { name: "Delete item" }));
      yield* play.expect(alertDialog).toExist();
      yield* play.click(HtmlLocator.role("button", { name: "Keep item" }));
      yield* play.expect(alertDialog).toBeAbsent();
      yield* play.expect(Locator.text("Deleted")).toBeAbsent();

      yield* play.click(HtmlLocator.role("button", { name: "Delete item" }));
      yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));
      yield* play.expect(Locator.text("Deleted")).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const ConfirmMsg = UiSchema.TaggedEnum({
    Archive: {},
    Cancel: {},
    Confirm: {},
    TypedName: { value: Schema.String },
  });

  const ConfirmDemo = Html.component({
    message: ConfirmMsg,
    model: Schema.Struct({ archived: Schema.Boolean, name: Schema.String }),
    name: "ConfirmDemo",
    props: Schema.Struct({ withField: Schema.Boolean }),
  }).make({
    init: () => ({ archived: false, name: "" }),
    update: {
      Archive: ($) => $.evolve({ archived: true }),
      Cancel: ($) => $.model,
      Confirm: ($) => $.model,
      TypedName: ($, { value }) => $.evolve({ name: value }),
    },
    view: (h, model) =>
      h.div.children(
        model.archived && h.p.children("Archived"),
        uiAlertDialog(h, {
          cancelLabel: "Keep it",
          confirmLabel: "Delete label",
          description: "Posts keep their other labels.",
          destructive: true,
          key: "confirm-demo",
          onCancel: () => ConfirmMsg.Cancel(),
          onConfirm: () => ConfirmMsg.Confirm(),
          open: true,
          tertiary: { label: "Archive", onPress: ConfirmMsg.Archive() },
          title: "Delete the label?",
          ...(h.props.withField
            ? {
                body: uiInput(h, {
                  ariaLabel: "Type the label's name",
                  onUpdate: (value) => ConfirmMsg.TypedName({ value }),
                  value: model.name,
                }),
              }
            : {}),
        }),
      ),
  });

  it.effect("uiAlertDialog opens on the safe answer, never the destructive one", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ConfirmDemo, { withField: false });

      yield* play
        .expect(HtmlLocator.role("button", { name: "Keep it" }))
        .toHaveAttribute("autofocus", "");
      yield* play
        .expect(HtmlLocator.role("button", { name: "Delete label" }))
        .toHaveAttribute("autofocus", false);
      yield* play
        .expect(HtmlLocator.role("button", { name: "Archive" }))
        .toHaveAttribute("autofocus", false);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  // With a field in its body, the safe answer gives up its autofocus, so
  // the kit opens the dialog on the field. Where focus lands is checked in a
  // browser (peal-e2e overlay-focus): this host runs no focus.
  it.effect("uiAlertDialog with a field in its body puts no autofocus on its safe answer", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ConfirmDemo, { withField: true });

      yield* play.expect(HtmlLocator.role("textbox", { name: "Type the label's name" })).toExist();
      yield* play
        .expect(HtmlLocator.role("button", { name: "Keep it" }))
        .toHaveAttribute("autofocus", false);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("uiAlertDialog's tertiary answer sends its own message", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ConfirmDemo, { withField: false });

      yield* play.click(HtmlLocator.role("button", { name: "Archive" }));
      yield* play.expect(Locator.text("Archived")).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const DrawerMsg = UiSchema.TaggedEnum({ Close: {}, Open: {} });

  const DrawerDemo = Html.component({
    message: DrawerMsg,
    model: Schema.Struct({ open: Schema.Boolean }),
    name: "DrawerDemo",
  }).make({
    init: () => ({ open: false }),
    update: {
      Close: ($) => $.evolve({ open: false }),
      Open: ($) => $.evolve({ open: true }),
    },
    view: (h, model) =>
      h.div.children(
        uiButton(h, { onPress: DrawerMsg.Open() }).children("Open drawer"),
        uiDrawer(h, {
          content: h.p.children("Inspector details"),
          description: "Post metadata",
          key: "demo-drawer",
          onClose: () => DrawerMsg.Close(),
          open: model.open,
          side: "right",
          title: "Post inspector",
        }),
      ),
  });

  it.effect("uiDrawer mounts dialog on open and unmounts cleanly on close", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DrawerDemo, {});
      const drawer = HtmlLocator.role("dialog", { name: "Post inspector" });

      yield* play.expect(drawer).toBeAbsent();
      yield* play.click(HtmlLocator.role("button", { name: "Open drawer" }));
      yield* play.expect(drawer).toExist();
      yield* play.expect(Locator.text("Inspector details")).toExist();
      yield* play.click(HtmlLocator.role("button", { name: "Close" }));
      yield* play.expect(drawer).toBeAbsent();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const PopoverMsg = UiSchema.TaggedEnum({ Close: {}, Open: {} });

  const PopoverDemo = Html.component({
    message: PopoverMsg,
    model: Schema.Struct({ open: Schema.Boolean }),
    name: "PopoverDemo",
  }).make({
    init: () => ({ open: false }),
    update: {
      Close: ($) => $.evolve({ open: false }),
      Open: ($) => $.evolve({ open: true }),
    },
    view: (h, model) =>
      uiPopover(h, {
        content: h.p.children("Filter options"),
        key: "demo-popover",
        onClose: () => PopoverMsg.Close(),
        onOpen: () => PopoverMsg.Open(),
        open: model.open,
        trigger: "Filters",
      }),
  });

  it.effect(
    "uiPopover toggles content via trigger without leaking hidden content when closed",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PopoverDemo, {});
        const trigger = HtmlLocator.role("button", { name: "Filters" });

        yield* play.expect(Locator.text("Filter options")).toBeAbsent();
        yield* play.click(trigger);
        yield* play.expect(Locator.text("Filter options")).toExist();
        yield* play.click(trigger);
        yield* play.expect(Locator.text("Filter options")).toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const MenuMsg = UiSchema.TaggedEnum({
    Close: {},
    Open: {},
    Select: { value: Schema.String },
  });

  const DropdownDemo = Html.component({
    message: MenuMsg,
    model: Schema.Struct({
      open: Schema.Boolean,
      picked: Schema.String,
      pinned: Schema.Boolean,
    }),
    name: "DropdownDemo",
  }).make({
    init: () => ({ open: false, picked: "none", pinned: false }),
    update: {
      Close: ($) => $.evolve({ open: false }),
      Open: ($) => $.evolve({ open: true }),
      Select: ($, { value }) =>
        value === "pin"
          ? $.evolve({ open: false, pinned: (p) => !p })
          : $.evolve({ open: false, picked: value }),
    },
    view: (h, model) =>
      h.div.children(
        h.p.attr("data-testid", "menu-state").children(`${model.picked}:${String(model.pinned)}`),
        uiDropdownMenu(h, {
          items: [
            { label: "Duplicate", value: "duplicate" },
            { checked: model.pinned, label: "Pin to top", value: "pin" },
            { disabled: true, label: "Archive", value: "archive" },
          ],
          key: "demo-menu",
          onClose: () => MenuMsg.Close(),
          onOpen: () => MenuMsg.Open(),
          onSelect: (value) => MenuMsg.Select({ value }),
          open: model.open,
          trigger: "Actions",
        }),
      ),
  });

  it.effect("uiDropdownMenu picks items, toggles checkbox items, and marks disabled items", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DropdownDemo, {});
      const trigger = HtmlLocator.role("button", { name: "Actions" });

      yield* play.click(trigger);
      yield* play.expect(HtmlLocator.role("menuitem", { name: "Duplicate" })).toExist();
      yield* play
        .expect(HtmlLocator.role("menuitem", { name: "Archive" }))
        .toHaveAttribute("aria-disabled", "true");

      yield* play.click(HtmlLocator.role("menuitem", { name: "Duplicate" }));
      yield* play.expect(Locator.testId("menu-state")).toHaveText("duplicate:false");

      yield* play.click(trigger);
      yield* play.click(HtmlLocator.role("menuitemcheckbox", { name: "Pin to top" }));
      yield* play.expect(Locator.testId("menu-state")).toHaveText("duplicate:true");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const ContextMenuDemo = Html.component({
    message: MenuMsg,
    model: Schema.Struct({ open: Schema.Boolean, picked: Schema.String }),
    name: "ContextMenuDemo",
  }).make({
    init: () => ({ open: false, picked: "none" }),
    update: {
      Close: ($) => $.evolve({ open: false }),
      Open: ($) => $.evolve({ open: true }),
      Select: ($, { value }) => $.evolve({ open: false, picked: value }),
    },
    view: (h, model) =>
      h.div.children(
        h.p.attr("data-testid", "ctx-picked").children(model.picked),
        uiContextMenu(h, {
          items: [{ label: "Copy link", value: "copy-link" }],
          key: "demo-ctx",
          onClose: () => MenuMsg.Close(),
          onOpen: () => MenuMsg.Open(),
          onSelect: (value) => MenuMsg.Select({ value }),
          open: model.open,
          target: h.div.attr("data-testid", "ctx-target").children("Post row"),
        }),
      ),
  });

  it.effect("uiContextMenu opens on contextmenu event and emits selected value", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ContextMenuDemo, {});

      yield* play.fire(Locator.testId("ctx-target"), "contextmenu", { x: 10, y: 10 });
      yield* play.click(HtmlLocator.role("menuitem", { name: "Copy link" }));
      yield* play.expect(Locator.testId("ctx-picked")).toHaveText("copy-link");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const SelectMsg = UiSchema.TaggedEnum({
    Change: { value: Schema.String },
    Close: {},
    Open: {},
  });

  const SelectDemo = Html.component({
    message: SelectMsg,
    model: Schema.Struct({ open: Schema.Boolean, value: Schema.String }),
    name: "SelectDemo",
  }).make({
    init: () => ({ open: false, value: "en" }),
    update: {
      Change: ($, { value }) => $.evolve({ open: false, value }),
      Close: ($) => $.evolve({ open: false }),
      Open: ($) => $.evolve({ open: true }),
    },
    view: (h, model) =>
      h.div.children(
        h.p.attr("data-testid", "select-val").children(model.value),
        uiSelect(h, {
          ariaLabel: "Language",
          items: [
            { label: "English", value: "en" },
            { label: "Français", value: "fr" },
            { disabled: true, label: "Deutsch", value: "de" },
          ],
          key: "demo-select",
          onChange: (value) => SelectMsg.Change({ value }),
          onClose: () => SelectMsg.Close(),
          onOpen: () => SelectMsg.Open(),
          open: model.open,
          value: model.value,
        }),
      ),
  });

  it.effect(
    "uiSelect opens listbox, updates value on option click, and marks disabled options",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SelectDemo, {});

        yield* play.click(HtmlLocator.role("combobox", { name: "Language" }));
        yield* play
          .expect(HtmlLocator.role("option", { name: "Deutsch" }))
          .toHaveAttribute("aria-disabled", "true");
        yield* play.click(HtmlLocator.role("option", { name: "Français" }));
        yield* play.expect(Locator.testId("select-val")).toHaveText("fr");
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const PlaceholderSelectDemo = Html.component({
    message: SelectMsg,
    model: Schema.Struct({ open: Schema.Boolean, value: Schema.String }),
    name: "PlaceholderSelectDemo",
    props: Schema.Struct({ initialValue: Schema.String }),
  }).make({
    init: ($) => ({ open: false, value: $.props.initialValue }),
    update: {
      Change: ($, { value }) => $.evolve({ open: false, value }),
      Close: ($) => $.evolve({ open: false }),
      Open: ($) => $.evolve({ open: true }),
    },
    view: (h, model) =>
      uiSelect(h, {
        ariaLabel: "Platform",
        items: [
          { label: "Bluesky", value: "bluesky" },
          { label: "Mastodon", value: "mastodon" },
        ],
        key: "placeholder-select",
        onChange: (value) => SelectMsg.Change({ value }),
        onClose: () => SelectMsg.Close(),
        onOpen: () => SelectMsg.Open(),
        open: model.open,
        placeholder: "Choose a platform",
        value: model.value,
      }),
  });

  it.effect(
    "uiSelect renders placeholder when value is empty and selected option label when value is set",
    () =>
      Effect.gen(function* () {
        const empty = yield* HtmlPlay.make(PlaceholderSelectDemo, { initialValue: "" });
        const emptyTrigger = HtmlLocator.role("combobox", { name: "Platform" });

        yield* empty.expect(emptyTrigger).toHaveText("Choose a platform");
        yield* empty.click(emptyTrigger);
        yield* empty.click(HtmlLocator.role("option", { name: "Bluesky" }));
        yield* empty.expect(emptyTrigger).toHaveText("Bluesky");

        const filled = yield* HtmlPlay.make(PlaceholderSelectDemo, { initialValue: "bluesky" });
        const filledTrigger = HtmlLocator.role("combobox", { name: "Platform" });

        yield* filled.expect(filledTrigger).toHaveText("Bluesky");
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const ComboMsg = UiSchema.TaggedEnum({
    Change: { value: Schema.NullOr(Schema.String) },
    Close: {},
    Input: { text: Schema.String },
    Open: {},
  });

  const ComboboxDemo = Html.component({
    message: ComboMsg,
    model: Schema.Struct({
      inputValue: Schema.String,
      open: Schema.Boolean,
      value: Schema.NullOr(Schema.String),
    }),
    name: "ComboboxDemo",
  }).make({
    init: () => ({ inputValue: "", open: false, value: null }),
    update: {
      Change: ($, { value }) => $.evolve({ open: false, value }),
      Close: ($) => $.evolve({ open: false }),
      Input: ($, { text }) => $.evolve({ inputValue: text, open: true }),
      Open: ($) => $.evolve({ open: true }),
    },
    view: (h, model) =>
      h.div.children(
        h.p.attr("data-testid", "combo-val").children(model.value ?? "none"),
        uiCombobox(h, {
          ariaLabel: "Channel",
          emptyText: "No channels match",
          inputValue: model.inputValue,
          items: [
            { label: "Alpha Mastodon", value: "alpha" },
            { label: "Beta Bluesky", value: "beta" },
            { label: "Gamma LinkedIn", value: "gamma" },
          ],
          key: "demo-combo",
          onChange: (value) => ComboMsg.Change({ value }),
          onClose: () => ComboMsg.Close(),
          onInputValue: (text) => ComboMsg.Input({ text }),
          onOpen: () => ComboMsg.Open(),
          open: model.open,
          value: model.value,
        }),
      ),
  });

  it.effect(
    "uiCombobox filters options by query, navigates filtered results with keyboard, and shows empty state",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ComboboxDemo, {});
        const input = HtmlLocator.role("combobox", { name: "Channel" });

        // Typing "beta" narrows list to only Beta Bluesky.
        yield* play.type(input, "beta");
        yield* play.expect(HtmlLocator.role("option", { name: "Beta Bluesky" })).toExist();
        yield* play.expect(HtmlLocator.role("option", { name: "Alpha Mastodon" })).toBeAbsent();

        // ArrowDown + Enter MUST pick the visible filtered item ("beta"), never hidden "alpha".
        yield* play.keydown(input, "ArrowDown");
        yield* play.keydown(input, "Enter");
        yield* play.expect(Locator.testId("combo-val")).toHaveText("beta");

        // Typing a non-matching query renders emptyText.
        yield* play.type(input, "zzz-unknown");
        yield* play.expect(Locator.text("No channels match")).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const CalMsg = UiSchema.TaggedEnum({
    Close: {},
    Month: { month: Schema.DateTimeUtc },
    Open: {},
    Pick: { date: Schema.NullOr(Schema.DateTimeUtc) },
  });

  const dec2026 = DateTime.makeUnsafe("2026-12-01T00:00:00Z");

  const CalendarAndPickerDemo = Html.component({
    message: CalMsg,
    model: Schema.Struct({
      month: Schema.DateTimeUtc,
      open: Schema.Boolean,
      picked: Schema.NullOr(Schema.DateTimeUtc),
    }),
    name: "CalendarAndPickerDemo",
  }).make({
    init: () => ({ month: dec2026, open: false, picked: null }),
    update: {
      Close: ($) => $.evolve({ open: false }),
      Month: ($, { month }) => $.evolve({ month }),
      Open: ($) => $.evolve({ open: true }),
      Pick: ($, { date }) => $.evolve({ open: false, picked: date }),
    },
    view: (h, model) =>
      h.div.children(
        h.p
          .attr("data-testid", "picked-date")
          .children(model.picked === null ? "none" : DateTime.formatIsoDateUtc(model.picked)),
        uiCalendar(h, {
          key: "demo-cal",
          month: model.month,
          onMonthChange: (month) => CalMsg.Month({ month }),
          onPick: (date) => CalMsg.Pick({ date }),
          today: dec2026,
          value: model.picked,
        }),
        uiDatePicker(h, {
          ariaLabel: "Publish date",
          key: "demo-picker",
          month: model.month,
          onClose: () => CalMsg.Close(),
          onMonthChange: (month) => CalMsg.Month({ month }),
          onOpen: () => CalMsg.Open(),
          onPick: (date) => CalMsg.Pick({ date }),
          open: model.open,
          today: dec2026,
          value: model.picked,
        }),
      ),
  });

  it.effect("uiCalendar navigates months and picks dates, and uiDatePicker opens its popup", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CalendarAndPickerDemo, {});

      // Advance month from December 2026 to January 2027, then pick day 15.
      yield* play.click(HtmlLocator.role("button", { name: "Next month" }));
      yield* play.click(HtmlLocator.role("button", { name: /15/u }));
      yield* play.expect(Locator.testId("picked-date")).toHaveText("2027-01-15");

      // Open DatePicker popup via its trigger button.
      yield* play.click(HtmlLocator.role("button", { name: "Publish date" }));
      yield* play.expect(HtmlLocator.role("dialog", { name: "Publish date" })).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const TooltipMsg = UiSchema.TaggedEnum({ Close: {}, Open: {} });

  const TooltipDemo = Html.component({
    message: TooltipMsg,
    model: Schema.Struct({ open: Schema.Boolean }),
    name: "TooltipDemo",
  }).make({
    init: () => ({ open: false }),
    update: {
      Close: ($) => $.evolve({ open: false }),
      Open: ($) => $.evolve({ open: true }),
    },
    view: (h, model) =>
      withTooltips(
        h,
        uiTooltip(h, {
          key: "demo-tip",
          label: "Schedule post",
          onClose: () => TooltipMsg.Close(),
          onOpen: () => TooltipMsg.Open(),
          open: model.open,
          shortcut: "⌘S",
          trigger: "Save",
        }),
      ),
  });

  it.effect("uiTooltip opens on focus and closes on blur under withTooltips", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(TooltipDemo, {});
      const trigger = HtmlLocator.role("button", { name: "Save" });

      yield* play.expect(HtmlLocator.role("tooltip")).toBeAbsent();
      yield* play.focus(trigger);
      yield* play.expect(HtmlLocator.role("tooltip")).toExist();
      yield* play.blur(trigger);
      yield* play.expect(HtmlLocator.role("tooltip")).toBeAbsent();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const TabsMsg = UiSchema.TaggedEnum({
    Select: { value: Schema.String },
  });

  const TabsDemo = Html.component({
    message: TabsMsg,
    model: Schema.Struct({ tab: Schema.String }),
    name: "TabsDemo",
  }).make({
    init: () => ({ tab: "general" }),
    update: {
      Select: ($, { value }) => $.evolve({ tab: value }),
    },
    view: (h, model) =>
      uiTabs(h, {
        key: "settings-tabs",
        onChange: (value) => TabsMsg.Select({ value }),
        panel: (active) => h.p.children(`Panel: ${active}`),
        tabs: [
          { label: "General", value: "general" },
          { count: 3, label: "Members", value: "members" },
        ],
        value: model.tab,
      }),
  });

  it.effect("switches uiTabs with keyboard ArrowRight roving focus and ARIA selection", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(TabsDemo, {});
      const general = HtmlLocator.role("tab", { name: "General" });
      const members = HtmlLocator.role("tab", { name: /Members/u });

      yield* play.expect(Locator.text("Panel: general")).toExist();
      yield* play.keydown(general, "ArrowRight");
      yield* play.expect(members).toHaveAttribute("tabindex", "0");
      yield* play.click(members);
      yield* play.expect(members).toHaveAttribute("aria-selected", "true");
      yield* play.expect(Locator.text("Panel: members")).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const ControlsMsg = UiSchema.TaggedEnum({
    Checked: { checked: Schema.Boolean },
    Radio: { value: Schema.String },
    Slide: { value: Schema.Finite },
    Submitted: {},
    Switch: { checked: Schema.Boolean },
    Theme: { preference: Schema.Literals(["system", "light", "dark"]) },
    ToggleAcc: { open: Schema.Array(Schema.String) },
    ToolbarPressed: { action: Schema.String },
    TypedName: { value: Schema.String },
  });

  const ControlsDemo = Html.component({
    message: ControlsMsg,
    model: Schema.Struct({
      acc: Schema.Array(Schema.String),
      checked: Schema.Boolean,
      enabled: Schema.Boolean,
      mode: Schema.String,
      name: Schema.String,
      slider: Schema.Finite,
      submitted: Schema.Finite,
      theme: Schema.Literals(["system", "light", "dark"]),
      toolbarAction: Schema.String,
    }),
    name: "ControlsDemo",
  }).make({
    init: () => ({
      acc: [],
      checked: false,
      enabled: false,
      mode: "a",
      name: "",
      slider: 10,
      submitted: 0,
      theme: "system",
      toolbarAction: "none",
    }),
    update: {
      Checked: ($, { checked }) => $.evolve({ checked }),
      Radio: ($, { value }) => $.evolve({ mode: value }),
      Slide: ($, { value }) => $.evolve({ slider: value }),
      Submitted: ($) => $.evolve({ submitted: (n) => n + 1 }),
      Switch: ($, { checked }) => $.evolve({ enabled: checked }),
      Theme: ($, { preference }) => $.evolve({ theme: preference }),
      ToggleAcc: ($, { open }) => $.evolve({ acc: [...open] }),
      ToolbarPressed: ($, { action }) => $.evolve({ toolbarAction: action }),
      TypedName: ($, { value }) => $.evolve({ name: value }),
    },
    view: (h, model) =>
      h.div.children(
        uiForm(
          h,
          { key: "demo-form", onSubmit: () => ControlsMsg.Submitted() },
          uiInput(h, {
            ariaLabel: "Workspace name",
            onUpdate: (value) => ControlsMsg.TypedName({ value }),
            value: model.name,
          }),
          h.button.attr("type", "submit").children("Save form"),
        ),
        h.p.attr("data-testid", "form-count").children(String(model.submitted)),
        uiSwitch(h, {
          ariaLabel: "Enable alerts",
          checked: model.enabled,
          onToggle: (checked) => ControlsMsg.Switch({ checked }),
        }),
        uiCheckbox(h, {
          ariaLabel: "Accept terms",
          checked: model.checked,
          id: "accept-terms",
          onToggle: (checked) => ControlsMsg.Checked({ checked }),
        }),
        uiRadioGroup(h, {
          ariaLabel: "Mode",
          items: [
            { label: "Option A", value: "a" },
            { label: "Option B", value: "b" },
          ],
          key: "mode-radio",
          onChange: (value) => ControlsMsg.Radio({ value }),
          value: model.mode,
        }),
        h.p.attr("data-testid", "radio-val").children(model.mode),
        uiSlider(h, {
          ariaLabel: "Accounts",
          key: "accounts-slider",
          max: 50,
          min: 1,
          onMove: (value) => ControlsMsg.Slide({ value }),
          value: model.slider,
        }),
        h.p.attr("data-testid", "slider-val").children(String(model.slider)),
        uiThemeToggle(h, {
          onChange: (preference) => ControlsMsg.Theme({ preference }),
          preference: model.theme,
        }),
        uiAccordion(h, {
          items: [
            {
              content: h.p.children("Answer one"),
              title: "Question one",
              value: "q1",
            },
          ],
          key: "faq",
          onChange: (open) => ControlsMsg.ToggleAcc({ open: [...open] }),
          value: model.acc,
        }),
        uiToolbar(h, {
          ariaLabel: "Formatting",
          controls: [
            {
              kind: "button",
              label: "Bold",
              onPress: ControlsMsg.ToolbarPressed({ action: "bold" }),
              value: "bold",
            },
            {
              disabled: true,
              kind: "button",
              label: "Italic",
              onPress: ControlsMsg.ToolbarPressed({ action: "italic" }),
              value: "italic",
            },
            { kind: "separator" },
            {
              kind: "button",
              label: "Code",
              onPress: ControlsMsg.ToolbarPressed({ action: "code" }),
              value: "code",
            },
          ],
          key: "demo-toolbar",
        }),
        h.p.attr("data-testid", "toolbar-action").children(model.toolbarAction),
      ),
  });

  it.effect(
    "drives Form, Input, Switch, Checkbox, RadioGroup, Slider, ThemeToggle, Accordion, and Toolbar via ARIA roles",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ControlsDemo, {});

        yield* play.type(HtmlLocator.role("textbox", { name: "Workspace name" }), "Maple");
        yield* play
          .expect(HtmlLocator.role("textbox", { name: "Workspace name" }))
          .toHaveValue("Maple");
        yield* play.click(HtmlLocator.role("button", { name: "Save form" }));
        yield* play.expect(Locator.testId("form-count")).toHaveText("1");

        yield* play.click(HtmlLocator.role("switch", { name: "Enable alerts" }));
        yield* play
          .expect(HtmlLocator.role("switch", { name: "Enable alerts" }))
          .toHaveAttribute("aria-checked", "true");

        yield* play.click(HtmlLocator.role("checkbox", { name: "Accept terms" }));
        yield* play
          .expect(HtmlLocator.role("checkbox", { name: "Accept terms" }))
          .toHaveAttribute("aria-checked", "true");

        yield* play.click(HtmlLocator.role("radio", { name: "Option B" }));
        yield* play.expect(Locator.testId("radio-val")).toHaveText("b");

        const slider = HtmlLocator.role("slider", { name: "Accounts" });
        yield* play.keydown(slider, "ArrowRight");
        yield* play.expect(Locator.testId("slider-val")).toHaveText("11");

        yield* play.click(HtmlLocator.role("button", { name: "Dark" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Dark" }))
          .toHaveAttribute("aria-pressed", "true");

        yield* play.click(HtmlLocator.role("button", { name: "Question one" }));
        yield* play.expect(Locator.text("Answer one")).toExist();

        // Toolbar keeps disabled Italic focusable per ARIA toolbar pattern, then moves to Code.
        const boldBtn = HtmlLocator.role("button", { name: "Bold" });
        const italicBtn = HtmlLocator.role("button", { name: "Italic" });
        const codeBtn = HtmlLocator.role("button", { name: "Code" });
        yield* play.keydown(boldBtn, "ArrowRight");
        yield* play.expect(italicBtn).toHaveAttribute("tabindex", "0");
        yield* play.keydown(italicBtn, "ArrowRight");
        yield* play.expect(codeBtn).toHaveAttribute("tabindex", "0");
        yield* play.click(codeBtn);
        yield* play.expect(Locator.testId("toolbar-action")).toHaveText("code");
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const ToolbarPopoverMsg = UiSchema.TaggedEnum({
    Bold: {},
    Closed: {},
    Opened: {},
    TypedAddress: { value: Schema.String },
  });

  const ToolbarPopoverDemo = Html.component({
    message: ToolbarPopoverMsg,
    model: Schema.Struct({ address: Schema.String, open: Schema.Boolean }),
    name: "ToolbarPopoverDemo",
  }).make({
    init: () => ({ address: "", open: false }),
    update: {
      Bold: ($) => $.model,
      Closed: ($) => $.evolve({ open: false }),
      Opened: ($) => $.evolve({ open: true }),
      TypedAddress: ($, { value }) => $.evolve({ address: value }),
    },
    view: (h, model) =>
      uiToolbar(h, {
        ariaLabel: "Tools",
        controls: [
          { kind: "button", label: "Bold", onPress: ToolbarPopoverMsg.Bold(), value: "bold" },
          { kind: "separator" },
          {
            ariaLabel: "Insert a link",
            content: uiInput(h, {
              ariaLabel: "Address",
              onUpdate: (value) => ToolbarPopoverMsg.TypedAddress({ value }),
              value: model.address,
            }),
            key: "demo-link-popover",
            kind: "popover",
            label: "Link",
            onClose: () => ToolbarPopoverMsg.Closed(),
            onOpen: () => ToolbarPopoverMsg.Opened(),
            open: model.open,
            value: "link",
          },
        ],
        gap: "wide",
        key: "demo-popover-toolbar",
      }),
  });

  it.effect(
    "puts a popover's pill in the toolbar's arrow-key order and opens its field on a press",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ToolbarPopoverDemo, {});
        const bold = HtmlLocator.role("button", { name: "Bold" });
        const link = HtmlLocator.role("button", { name: "Insert a link" });

        yield* play.expect(HtmlLocator.role("toolbar", { name: "Tools" })).toExist();
        yield* play.expect(link).toHaveAttribute("tabindex", "-1");
        yield* play.keydown(bold, "ArrowRight");
        yield* play.expect(link).toHaveAttribute("tabindex", "0");

        yield* play.expect(HtmlLocator.role("textbox", { name: "Address" })).toBeAbsent();
        yield* play.click(link);
        yield* play.expect(link).toHaveAttribute("aria-expanded", "true");
        yield* play.expect(HtmlLocator.role("textbox", { name: "Address" })).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const ChartDemo = Html.component({
    message: Schema.Never,
    model: Schema.Struct({}),
    name: "ChartDemo",
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      h.div.children(
        uiBarChart(
          h,
          [
            { label: "Mon", secondary: 4, value: 10 },
            { label: "Tue", secondary: 0, value: 0 },
          ],
          { ariaLabel: "Organic vs paid clicks" },
        ),
        uiLineChart(h, [], { ariaLabel: "Empty reach trend" }),
        uiLineChart(h, [{ label: "Only", value: 5 }], { ariaLabel: "Single point trend" }),
      ),
  });

  it.effect(
    "uiBarChart and uiLineChart render accessible figures and survive empty/zero series",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ChartDemo, {});

        yield* play.expect(HtmlLocator.role("img", { name: "Organic vs paid clicks" })).toExist();
        yield* play.expect(HtmlLocator.role("img", { name: "Empty reach trend" })).toExist();
        yield* play.expect(HtmlLocator.role("img", { name: "Single point trend" })).toExist();
        yield* play.expect(Locator.text("Mon")).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const ToastMsg = UiSchema.TaggedEnum({ Fail: {}, Trigger: {} });

  class PushToastCmd extends Command.Service<PushToastCmd>()("DemoPushToast", {
    args: Schema.Struct({ type: Schema.Literals(["success", "error"]) }),
    success: Schema.Void,
  }) {}

  const PushToastLayer = PushToastCmd.toLayer(
    Effect.gen(function* () {
      const toaster = yield* Toaster;

      return ({ type }) =>
        toaster.add(
          type === "success"
            ? {
                description: "Scheduled for 09:00 UTC",
                id: "toast-1",
                title: "Post saved",
                type: "success",
              }
            : { id: "toast-2", title: "The post could not be saved.", type: "error" },
        );
    }),
  );

  const ToastDemo = Html.component({
    message: ToastMsg,
    model: Schema.Struct({}),
    name: "ToastDemo",
  }).make({
    init: () => ({}),
    update: {
      Fail: ($) => $.run(PushToastCmd.make({ type: "error" }).pipe(Command.asNoop)),
      Trigger: ($) => $.run(PushToastCmd.make({ type: "success" }).pipe(Command.asNoop)),
    },
    view: (h) =>
      withToasts(
        h,
        h.div.children(
          uiButton(h, { onPress: ToastMsg.Trigger() }).children("Notify"),
          uiButton(h, { onPress: ToastMsg.Fail() }).children("Fail"),
        ),
      ),
  });

  it.effect(
    "withToasts relays a transient toast into the Notifications region without a close button",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ToastDemo, {});

        yield* play.expect(HtmlLocator.role("region", { name: "Notifications (F6)" })).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Notify" }));
        yield* play.expect(Locator.text("Post saved")).toExist();
        yield* play.expect(Locator.text("Scheduled for 09:00 UTC")).toExist();
        yield* play.expect(HtmlLocator.role("button", { name: "Close" })).toBeAbsent();
      }).pipe(
        Effect.provide([TestHost.layer(), Layer.provideMerge(PushToastLayer, Toaster.layer)]),
        Effect.scoped,
      ),
  );

  it.effect("withToasts keeps a close button on an error toast, which closes it", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ToastDemo, {});

      yield* play.click(HtmlLocator.role("button", { name: "Fail" }));
      yield* play.expect(Locator.text("The post could not be saved.")).toExist();
      yield* play.click(HtmlLocator.role("button", { name: "Close" }));
      yield* play
        .expect(Locator.attr("data-slot", "toast"))
        .toHaveAttribute("data-ending-style", "");
    }).pipe(
      Effect.provide([TestHost.layer(), Layer.provideMerge(PushToastLayer, Toaster.layer)]),
      Effect.scoped,
    ),
  );

  it.effect("withToasts accepts a localized regionLabel for the toast region", () =>
    Effect.gen(function* () {
      const CustomToastDemo = Html.component({
        message: ToastMsg,
        model: Schema.Struct({}),
        name: "CustomToastDemo",
      }).make({
        init: () => ({}),
        update: {
          Fail: ($) => $.model,
          Trigger: ($) => $.model,
        },
        view: (h) =>
          withToasts(h, h.div.children("Body"), {
            closeLabel: "Fermer la notification",
            regionLabel: "Alertes (F6)",
          }),
      });

      const play = yield* HtmlPlay.make(CustomToastDemo, {});

      yield* play.expect(HtmlLocator.role("region", { name: "Alertes (F6)" })).toExist();
    }).pipe(
      Effect.provide([TestHost.layer(), Layer.provideMerge(PushToastLayer, Toaster.layer)]),
      Effect.scoped,
    ),
  );

  const SheetMsg = UiSchema.TaggedEnum({
    ChangedQuery: { query: Schema.String },
    Close: {},
    Open: {},
  });

  const SheetDemo = Html.component({
    message: SheetMsg,
    model: Schema.Struct({ open: Schema.Boolean, query: Schema.String }),
    name: "SheetDemo",
  }).make({
    init: () => ({ open: true, query: "" }),
    update: {
      ChangedQuery: ($, { query }) => $.evolve({ query }),
      Close: ($) => $.evolve({ open: false, query: "" }),
      Open: ($) => $.evolve({ open: true }),
    },
    view: (h, model) =>
      uiShortcutSheet(h, {
        emptyText: `No shortcut matches “${model.query}”.`,
        groups: [
          { id: "empty", rows: [], title: "Hidden empty group" },
          {
            id: "general",
            rows: [
              { keys: ["⌘", "K"], label: "Open the command menu" },
              { keys: ["C"], label: "New post" },
            ],
            title: "General",
          },
          {
            id: "nav",
            rows: [
              { keys: ["G", "P"], label: "Go to Posts" },
              { keys: ["G", "I"], label: "Go to Inbox" },
            ],
            title: "Go to",
          },
        ],
        key: "demo-shortcuts",
        onClose: () => SheetMsg.Close(),
        onQueryChange: (query) => SheetMsg.ChangedQuery({ query }),
        open: model.open,
        query: model.query,
        searchLabel: "Search shortcuts",
        thenLabel: "puis",
        title: "Keyboard shortcuts",
      }),
  });

  it.effect(
    "uiShortcutSheet omits empty groups, lists rows as terms and keys, and closes cleanly",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SheetDemo, {});
        const sheet = HtmlLocator.role("dialog", { name: "Keyboard shortcuts" });

        yield* play.expect(sheet).toExist();
        yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toExist();
        yield* play.expect(HtmlLocator.role("heading", { name: "Go to" })).toExist();
        yield* play.expect(Locator.text("Hidden empty group")).toBeAbsent();
        // Each row is a term (its label) and its keys, two groups of two.
        yield* play.expect(HtmlLocator.role("term")).toHaveCount(4);
        yield* play.expect(HtmlLocator.role("definition")).toHaveCount(4);
        // A sequence says "then" in the page's language between its keys.
        yield* play.expect(Locator.text("puis")).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "Close" }));
        yield* play.expect(sheet).toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("uiShortcutSheet filters its rows by label or keys and says when none matches", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SheetDemo, {});
      const search = HtmlLocator.role("searchbox", { name: "Search shortcuts" });

      yield* play.type(search, "inbox");
      yield* play.expect(Locator.text("Go to Inbox")).toExist();
      yield* play.expect(Locator.text("Go to Posts")).toBeAbsent();
      // A group left with no matching row goes, heading and all.
      yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toBeAbsent();

      yield* play.type(search, "g p");
      yield* play.expect(Locator.text("Go to Posts")).toExist();
      yield* play.expect(Locator.text("Go to Inbox")).toBeAbsent();

      yield* play.type(search, "zzz");
      yield* play.expect(Locator.text("No shortcut matches “zzz”.")).toExist();
      yield* play.expect(HtmlLocator.role("term")).toHaveCount(0);

      yield* play.type(search, "");
      yield* play.expect(Locator.text("Go to Posts")).toExist();
      yield* play.expect(Locator.text("New post")).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it("filterShortcutGroups reads a modifier by its name and skips the word between sequence keys", () => {
    const groups = [
      {
        id: "general",
        rows: [
          { keys: ["⌘", "K"], label: "Open the command menu" },
          { keys: ["⇧", "↓"], label: "Select down" },
          { keys: ["⌥", "1"], label: "First view" },
          { keys: ["G", "P"], label: "Go to Posts" },
        ],
        title: "General",
      },
    ];
    const labelsFor = (query: string) =>
      filterShortcutGroups(groups, query).flatMap((group) => group.rows.map((row) => row.label));

    for (const query of ["cmd k", "Command K", "ctrl+k", "control k", "mod k", "⌘k"]) {
      expect(labelsFor(query)).toEqual(["Open the command menu"]);
    }

    expect(labelsFor("shift")).toEqual(["Select down"]);
    expect(labelsFor("alt 1")).toEqual(["First view"]);
    expect(labelsFor("option+1")).toEqual(["First view"]);
    expect(labelsFor("g then p")).toEqual(["Go to Posts"]);
    expect(labelsFor("g puis p")).toEqual(["Go to Posts"]);
    expect(labelsFor("then")).toEqual([]);
  });

  const MixedMsg = UiSchema.TaggedEnum({ Toggle: { checked: Schema.Boolean } });

  const MixedDemo = Html.component({
    message: MixedMsg,
    model: Schema.Struct({ all: Schema.Boolean, mixed: Schema.Boolean }),
    name: "MixedDemo",
  }).make({
    init: () => ({ all: false, mixed: true }),
    update: {
      Toggle: ($, { checked }) => $.evolve({ all: checked, mixed: false }),
    },
    view: (h, model) =>
      uiCheckbox(h, {
        ariaLabel: "Select every post",
        checked: model.all,
        id: "mixed-demo",
        indeterminate: model.mixed,
        onToggle: (checked) => MixedMsg.Toggle({ checked }),
      }),
  });

  it.effect("uiCheckbox reports an indeterminate state as mixed and leaves it when pressed", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MixedDemo, {});
      const checkbox = HtmlLocator.role("checkbox", { name: "Select every post" });

      yield* play.expect(checkbox).toHaveAttribute("aria-checked", "mixed");
      yield* play.click(checkbox);
      yield* play.expect(checkbox).toHaveAttribute("aria-checked", "true");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const ContextCheckMsg = UiSchema.TaggedEnum({
    Close: {},
    Open: {},
    Select: { value: Schema.String },
  });

  const ContextCheckDemo = Html.component({
    message: ContextCheckMsg,
    model: Schema.Struct({ open: Schema.Boolean, pinned: Schema.Boolean }),
    name: "ContextCheckDemo",
  }).make({
    init: () => ({ open: true, pinned: true }),
    update: {
      Close: ($) => $.evolve({ open: false }),
      Open: ($) => $.evolve({ open: true }),
      Select: ($, { value }) =>
        value === "pin" ? $.evolve({ open: false, pinned: !$.model.pinned }) : $.model,
    },
    view: (h, model) =>
      uiContextMenu(h, {
        items: [
          { checked: model.pinned, label: "Pin to top", value: "pin" },
          { label: "Delete", value: "delete" },
        ],
        key: "ctx-check",
        onClose: () => ContextCheckMsg.Close(),
        onOpen: () => ContextCheckMsg.Open(),
        onSelect: (value) => ContextCheckMsg.Select({ value }),
        open: model.open,
        target: h.div.children("Target"),
      }),
  });

  it.effect("uiContextMenu renders checkable items with menuitemcheckbox semantics", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ContextCheckDemo, {});
      const pinItem = HtmlLocator.role("menuitemcheckbox", { name: "Pin to top" });

      yield* play.expect(pinItem).toExist();
      yield* play.expect(pinItem).toHaveAttribute("aria-checked", "true");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  // The menu stays drawn while the kit shows it (`mounted`), through its
  // close, so the kit can give focus back; this host ends the close at once.
  it.effect("uiContextMenu keeps no rows in the page once its close has ended", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ContextCheckDemo, {});

      yield* play.expect(Locator.text("Delete")).toExist();
      yield* play.click(HtmlLocator.role("menuitemcheckbox", { name: "Pin to top" }));
      yield* play.expect(Locator.text("Delete")).toBeAbsent();
      yield* play.expect(Locator.text("Pin to top")).toBeAbsent();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const RowMenuMsg = UiSchema.TaggedEnum({
    Closed: {},
    Focused: { key: Schema.String },
    Opened: { key: Schema.String },
    Picked: { key: Schema.String, value: Schema.String },
  });

  const rowMenuRows = [
    { key: "launch", title: "Launch thread" },
    { key: "holiday", title: "Holiday hours" },
    { key: "recap", title: "Weekly recap" },
  ] as const;

  // A listbox whose rows each open a context menu, as the Posts list's do:
  // the option itself is the menu's target (`uiContextMenu`'s `row`).
  const RowMenuDemo = Html.component({
    message: RowMenuMsg,
    model: Schema.Struct({
      active: Schema.NullOr(Schema.String),
      open: Schema.NullOr(Schema.String),
      picked: Schema.String,
    }),
    name: "RowMenuDemo",
  }).make({
    init: () => ({ active: null, open: null, picked: "none" }),
    update: {
      Closed: ($) => $.evolve({ open: null }),
      Focused: ($, { key }) => $.evolve({ active: key }),
      Opened: ($, { key }) => $.evolve({ open: key }),
      Picked: ($, { key, value }) => $.evolve({ open: null, picked: `${key}:${value}` }),
    },
    view: (h, model) =>
      h.div.children(
        h.p.attr("data-testid", "row-menu-picked").children(model.picked),
        uiDataList(h, {
          ariaLabel: "Posts",
          children: rowMenuRows.map((row) =>
            uiContextMenu(h, {
              items: [{ label: "Open the post", value: "open" }],
              key: `row-ctx-${row.key}`,
              onClose: () => RowMenuMsg.Closed(),
              onOpen: () => RowMenuMsg.Opened({ key: row.key }),
              onSelect: (value) => RowMenuMsg.Picked({ key: row.key, value }),
              open: model.open === row.key,
              row: (trigger) =>
                uiDataRow(h, {
                  active: model.active === row.key,
                  onFocusIn: RowMenuMsg.Focused({ key: row.key }),
                  rowKey: row.key,
                  selectable: true,
                  tabStop: row.key === (model.active ?? rowMenuRows[0].key),
                  title: row.title,
                  trigger,
                }),
            }),
          ),
          multiselectable: true,
        }),
      ),
  });

  it.effect(
    "uiContextMenu on a listbox's rows: the options are the menu's targets, with no unnamed tab stop between them and the list",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(RowMenuDemo, {});
        const list = HtmlLocator.role("listbox", { name: "Posts" });
        const options = Locator.inside(list, HtmlLocator.role("option"));
        const holiday = HtmlLocator.role("option", { name: /Holiday hours/u });
        // WCAG 4.1.2 and axe's aria-required-children: a focusable element
        // with no role and no name inside the listbox.
        const unnamedFocusable = Locator.inside(
          list,
          Locator.and(
            Locator.tag("div"),
            Locator.attr("tabindex"),
            Locator.not(Locator.attr("role")),
          ),
        );
        const tabStops = Locator.and(options, Locator.attr("tabindex", "0"));

        yield* play.expect(options).toHaveCount(3);
        yield* play.expect(unnamedFocusable).toBeAbsent();
        // One way in by Tab: the first row while none is active.
        yield* play.expect(tabStops).toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("option", { name: /Launch thread/u }))
          .toHaveAttribute("tabindex", "0");

        // Focus in a row makes it the active row and the tab stop.
        yield* play.fire(holiday, "focusin");
        yield* play.expect(holiday).toHaveAttribute("data-active", "true");
        yield* play.expect(holiday).toHaveAttribute("tabindex", "0");
        yield* play.expect(tabStops).toHaveCount(1);

        // The Menu key on the row itself opens its menu.
        yield* play.keydown(holiday, "ContextMenu");
        yield* play.click(HtmlLocator.role("menuitem", { name: "Open the post" }));
        yield* play.expect(Locator.testId("row-menu-picked")).toHaveText("holiday:open");

        // A right click on another row opens that row's menu.
        yield* play.fire(HtmlLocator.role("option", { name: /Weekly recap/u }), "contextmenu", {
          x: 10,
          y: 10,
        });
        yield* play.click(HtmlLocator.role("menuitem", { name: "Open the post" }));
        yield* play.expect(Locator.testId("row-menu-picked")).toHaveText("recap:open");
        yield* play.expect(unnamedFocusable).toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const FileDropMsg = UiSchema.TaggedEnum({
    Picked: {},
    ToggledDisabled: {},
  });

  const FileDropDemo = Html.component({
    message: FileDropMsg,
    model: Schema.Struct({ disabled: Schema.Boolean }),
    name: "FileDropDemo",
  }).make({
    init: () => ({ disabled: false }),
    update: {
      Picked: ($) => $.model,
      ToggledDisabled: ($) => $.evolve({ disabled: !$.model.disabled }),
    },
    view: (h, model) =>
      h.div.children(
        h.button
          .attr("type", "button")
          .on("click", () => FileDropMsg.ToggledDisabled())
          .children("Toggle"),
        uiFileDrop(h, {
          disabled: model.disabled,
          key: "demo-file-drop",
          label: "Choose files",
          onPick: () => FileDropMsg.Picked(),
        }),
      ),
  });

  // DESIGN.md, Form controls (File drop): the zone draws its drag and
  // disabled states from the attributes the kit sets on it, so every state
  // its look keys on must be one the kit sets.
  it.effect("uiFileDrop styles only the states the kit marks on it, and marks a drag over it", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(FileDropDemo, {});
      const zone = Locator.attr("data-slot", "file-drop");
      const marked = new Set<string>();
      const zoneAttrs = (): Readonly<Record<string, string | undefined>> =>
        play.root.get(zone).attrs ?? {};
      const markedNow = () => {
        for (const name of Object.keys(zoneAttrs())) marked.add(name);
      };

      yield* play.expect(Locator.and(zone, Locator.attr("data-drag-over"))).toBeAbsent();
      yield* play.fire(zone, "dragenter");
      yield* play.expect(Locator.and(zone, Locator.attr("data-drag-over"))).toExist();
      markedNow();
      yield* play.fire(zone, "dragleave");
      yield* play.expect(Locator.and(zone, Locator.attr("data-drag-over"))).toBeAbsent();

      yield* play.click(HtmlLocator.role("button", { name: "Toggle" }));
      yield* play.expect(Locator.and(zone, Locator.attr("data-disabled"))).toExist();
      markedNow();

      const styled = [...(zoneAttrs()["class"] ?? "").matchAll(/data-\[([a-z-]+)\]:/gu)].map(
        (match) => `data-${match[1] ?? ""}`,
      );

      expect(styled.length).toBeGreaterThan(0);
      for (const name of styled) expect(marked).toContain(name);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const RowAriaMsg = UiSchema.TaggedEnum({
    ToggleSelect: {},
  });

  const RowAriaDemo = Html.component({
    message: RowAriaMsg,
    model: Schema.Struct({ selected: Schema.Boolean }),
    name: "RowAriaDemo",
  }).make({
    init: () => ({ selected: false }),
    update: {
      ToggleSelect: ($) => $.evolve({ selected: !$.model.selected }),
    },
    view: (h, model) =>
      h.div.children(
        uiSidebarItem(h, { label: "Posts" }),
        uiDataList(h, {
          ariaLabel: "Rows",
          children: uiDataRow(h, {
            active: true,
            onToggleSelect: RowAriaMsg.ToggleSelect(),
            rowKey: "r-1",
            selectable: true,
            selected: model.selected,
            title: "Launch thread",
          }),
          multiselectable: true,
        }),
      ),
  });

  it.effect(
    "uiDataRow separates keyboard focus from aria-selected and a sidebar button is named by its label",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(RowAriaDemo, {});
        const row = HtmlLocator.role("option");
        const checkbox = HtmlLocator.role("checkbox", { name: "Launch thread" });
        const navBtn = HtmlLocator.role("button", { name: "Posts" });

        yield* play.expect(navBtn).toExist();
        yield* play.expect(row).toHaveAttribute("aria-selected", "false");
        yield* play.click(checkbox);
        yield* play.expect(row).toHaveAttribute("aria-selected", "true");
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const LinkRowsMsg = UiSchema.TaggedEnum({ Focused: { key: Schema.String } });

  const linkRows = [
    { key: "launch", title: "Launch thread" },
    { key: "holiday", title: "Holiday hours" },
  ] as const;

  // Link rows (the inbox's): each its own tab stop, or, given `tabStop`,
  // one roving tab stop with the list's keyboard model.
  const LinkRowsDemo = Html.component({
    message: LinkRowsMsg,
    model: Schema.Struct({ focused: Schema.NullOr(Schema.String) }),
    name: "LinkRowsDemo",
  }).make({
    init: () => ({ focused: null }),
    update: { Focused: ($, { key }) => $.evolve({ focused: key }) },
    view: (h, model) =>
      h.div.children(
        h.ul
          .attr("aria-label", "Own stops")
          .children(
            ...linkRows.map((row) =>
              h.li.children(
                uiDataRow(h, { href: `/own/${row.key}`, rowKey: row.key, title: row.title }),
              ),
            ),
          ),
        h.ul.attr("aria-label", "One stop").children(
          ...linkRows.map((row) =>
            h.li.children(
              uiDataRow(h, {
                href: `/one/${row.key}`,
                onFocusIn: LinkRowsMsg.Focused({ key: row.key }),
                rowKey: row.key,
                tabStop: row.key === (model.focused ?? linkRows[0].key),
                title: row.title,
              }),
            ),
          ),
        ),
      ),
  });

  it.effect("uiDataRow link rows are their own tab stops, or one roving stop given tabStop", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LinkRowsDemo, {});
      const own = HtmlLocator.role("list", { name: "Own stops" });
      const one = HtmlLocator.role("list", { name: "One stop" });
      const ownLinks = Locator.inside(own, HtmlLocator.role("link"));
      const oneStops = Locator.inside(
        one,
        Locator.and(HtmlLocator.role("link"), Locator.attr("tabindex", "0")),
      );
      const oneHoliday = Locator.inside(one, HtmlLocator.role("link", { name: /Holiday hours/u }));

      yield* play.expect(ownLinks).toHaveCount(2);
      yield* play.expect(Locator.and(ownLinks, Locator.attr("tabindex"))).toBeAbsent();
      yield* play.expect(oneStops).toHaveCount(1);
      yield* play.expect(oneHoliday).toHaveAttribute("tabindex", "-1");

      yield* play.fire(oneHoliday, "focusin");
      yield* play.expect(oneHoliday).toHaveAttribute("tabindex", "0");
      yield* play.expect(oneStops).toHaveCount(1);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const GroupHeaderMsg = UiSchema.TaggedEnum({
    Created: {},
    Toggled: {},
  });

  const GroupHeaderDemo = Html.component({
    message: GroupHeaderMsg,
    model: Schema.Struct({ collapsed: Schema.Boolean, created: Schema.Int }),
    name: "GroupHeaderDemo",
  }).make({
    init: () => ({ collapsed: false, created: 0 }),
    update: {
      Created: ($) => $.evolve({ created: $.model.created + 1 }),
      Toggled: ($) => $.evolve({ collapsed: !$.model.collapsed }),
    },
    view: (h, model) =>
      h.div.children(
        h.span.attr("data-testid", "created").children(String(model.created)),
        uiDataList(h, {
          ariaLabel: "Posts",
          children: [
            uiDataGroup(h, {
              children: model.collapsed
                ? []
                : [
                    uiDataRow(h, { rowKey: "g-1", title: "Launch thread" }),
                    uiDataRow(h, { rowKey: "g-2", title: "Holiday hours" }),
                  ],
              header: {
                collapsed: model.collapsed,
                count: 2,
                createLabel: "New post in Scheduled",
                onCreate: GroupHeaderMsg.Created(),
                onToggle: GroupHeaderMsg.Toggled(),
                title: "Scheduled",
                tone: "brand",
              },
              id: "demo-scheduled",
            }),
          ],
        }),
      ),
  });

  it.effect(
    "uiDataGroup is a group named by its header, whose chevron reports collapse with aria-expanded and whose + button creates in the group",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(GroupHeaderDemo, {});
        const chevron = HtmlLocator.role("button", { name: "Scheduled" });
        const group = HtmlLocator.role("group", { name: "Scheduled" });

        // The listbox owns the group, the group the options; the header's
        // buttons sit in the group, outside every option.
        yield* play.expect(group).toHaveAttribute("aria-labelledby", "demo-scheduled-name");
        yield* play
          .expect(Locator.inside(HtmlLocator.role("option"), HtmlLocator.role("button")))
          .toBeAbsent();

        yield* play.expect(chevron).toHaveAttribute("aria-expanded", "true");
        yield* play.expect(HtmlLocator.role("option")).toHaveCount(2);
        yield* play.click(chevron);
        yield* play.expect(chevron).toHaveAttribute("aria-expanded", "false");
        yield* play.expect(HtmlLocator.role("option")).toBeAbsent();
        yield* play.click(HtmlLocator.role("button", { name: "New post in Scheduled" }));
        yield* play.expect(Locator.attr("data-testid", "created")).toHaveText("1");
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const TrailingIsolationMsg = UiSchema.TaggedEnum({
    Deleted: {},
    Opened: {},
  });

  const TrailingIsolationDemo = Html.component({
    message: TrailingIsolationMsg,
    model: Schema.Struct({ deleted: Schema.Int, opened: Schema.Int }),
    name: "TrailingIsolationDemo",
  }).make({
    init: () => ({ deleted: 0, opened: 0 }),
    update: {
      Deleted: ($) => $.evolve({ deleted: $.model.deleted + 1 }),
      Opened: ($) => $.evolve({ opened: $.model.opened + 1 }),
    },
    view: (h, model) =>
      h.div.children(
        h.span.attr("data-testid", "counts").children(`${model.opened}:${model.deleted}`),
        uiDataList(h, {
          ariaLabel: "Items",
          children: uiDataRow(h, {
            onOpen: TrailingIsolationMsg.Opened(),
            rowKey: "r-iso",
            title: "Launch thread",
            trailing: uiButton(h, {
              onPress: TrailingIsolationMsg.Deleted(),
              size: "xs",
              variant: "ghost",
            }).children("Remove item"),
          }),
        }),
      ),
  });

  it.effect("uiDataRow trailing actions do not bubble into row onOpen", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(TrailingIsolationDemo, {});
      const counts = Locator.attr("data-testid", "counts");

      yield* play.expect(counts).toHaveText("0:0");
      yield* play.click(HtmlLocator.role("button", { name: "Remove item" }));
      yield* play.expect(counts).toHaveText("0:1");
      yield* play.click(Locator.text("Launch thread"));
      yield* play.expect(counts).toHaveText("1:1");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const IconTipDemo = Html.component({
    message: TooltipMsg,
    model: Schema.Struct({ open: Schema.Boolean }),
    name: "IconTipDemo",
  }).make({
    init: () => ({ open: false }),
    update: {
      Close: ($) => $.evolve({ open: false }),
      Open: ($) => $.evolve({ open: true }),
    },
    view: (h, model) =>
      withTooltips(
        h,
        uiTooltip(h, {
          key: "icon-tip",
          label: "Keyboard shortcuts",
          onClose: () => TooltipMsg.Close(),
          onOpen: () => TooltipMsg.Open(),
          open: model.open,
          trigger: h.span.attr("aria-hidden", "true").children("?"),
        }),
      ),
  });

  it.effect("uiTooltip assigns an accessible name to non-text triggers", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(IconTipDemo, {});

      yield* play.expect(HtmlLocator.role("button", { name: "Keyboard shortcuts" })).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );
});
