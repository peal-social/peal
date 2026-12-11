// Behaviour of the overlay primitives (DESIGN.md, Overlay placement and
// Menus; INTERACTIONS.md, Escape Layer Unwinding): when a tooltip shows,
// which row a menu or a select highlights when it opens, that Escape closes
// them, and the menu rows the kit draws for checkbox, radio and submenu
// entries. TestHost runs no `onMount`, so the kit never moves focus here:
// where focus goes when an overlay opens and closes is checked in a browser,
// by packages/peal-e2e/tests/overlay-focus.e2e.ts.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { LayoutList, Search, SlidersHorizontal } from "lucide";
import { icon } from "../src/effect/icon.ts";
import { uiDropdownMenu, uiSelect, withTooltips } from "../src/effect/overlays.ts";
import { IconPopover } from "../src/effect/overlays/icon-popover.ts";
import { TooltipTrigger } from "../src/effect/overlays/tooltip-trigger.ts";
import { uiFilterChip } from "../src/effect/primitives/display.ts";
import {
  PopoverSelect,
  uiDirectionToggle,
  uiDisplayPopover,
  uiDisplayRow,
  uiFilterOption,
  uiFilterPopover,
  uiFilterPopoverFooter,
  uiFilterSection,
} from "../src/effect/workspace/list-popovers.ts";
import { uiRailItem } from "../src/effect/workspace/rail.ts";
import { motionMs } from "../src/lib/design-tokens.ts";

describe("overlay primitives", () => {
  const TipMsg = UiSchema.TaggedEnum({ Pressed: {} });

  const TipDemo = Html.component({
    message: TipMsg,
    model: Schema.Finite,
    name: "TipDemo",
  }).make({
    init: () => 0,
    update: { Pressed: ($) => $.model + 1 },
    view: (h, presses) =>
      withTooltips(
        h,
        h.div.children(
          h.output.children(String(presses)),
          TooltipTrigger(h, {
            key: "search",
            onEmit: { Pressed: () => TipMsg.Pressed() },
            props: { label: "Command menu", shortcut: ["⌘", "K"] },
            slots: { content: icon(h, Search, "size-3.5") },
          }),
          uiRailItem(h, {
            href: "/posts",
            icon: LayoutList,
            key: "rail-posts",
            label: "Posts",
            shortcut: ["G", "P"],
          }),
        ),
      ),
  });

  // Commands start when the host settles, so settle before moving the clock.
  const wait = (millis: number) =>
    TestHost.settle.pipe(
      Effect.andThen(TestClock.adjust(`${millis} millis`)),
      Effect.andThen(TestHost.settle),
    );

  it.effect("TooltipTrigger shows its label and keys only after the tooltip delay", () =>
    Effect.gen(function* () {
      const root = yield* TestHost.mount(TipDemo, {});
      const trigger = Locator.attr("aria-label", "Command menu");
      const tips = () =>
        root.all(Locator.attr("data-slot", "tooltip-content")).map((node) => Locator.textOf(node));

      const isOpen = () => root.get(trigger).attrs?.["data-popup-open"] !== undefined;

      yield* TestHost.settle;
      // The label and its keycaps, in the tooltip the trigger opens.
      expect(tips()).toContain("Command menu⌘K");
      Locator.fire(root.get(trigger), "pointerenter");
      yield* wait(motionMs.tooltipDelay - 1);
      expect(isOpen()).toBe(false);

      yield* wait(1);
      expect(isOpen()).toBe(true);
    }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect("a tooltip's chord or single key is its trigger's aria-keyshortcuts", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(TipDemo, {});

      yield* play
        .expect(HtmlLocator.role("button", { name: "Command menu" }))
        .toHaveAttribute("aria-keyshortcuts", "Meta+K");
      // G then P is a sequence, which aria-keyshortcuts can't express.
      yield* play
        .expect(HtmlLocator.role("link", { name: "Posts" }))
        .toHaveAttribute("aria-keyshortcuts", false);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("TooltipTrigger passes presses to its parent", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(TipDemo, {});

      yield* play.click(HtmlLocator.role("button", { name: "Command menu" }));
      yield* play.expect(Locator.tag("output")).toHaveText("1");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("a rail link is named by a tooltip, not a native title", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(TipDemo, {});
      const link = HtmlLocator.role("link", { name: "Posts" });

      yield* play.expect(link).toExist();
      yield* play.expect(link).toHaveAttribute("href", "/posts");
      yield* play.expect(Locator.attr("title", "Posts")).toBeAbsent();

      yield* play.focus(link);
      yield* play.expect(HtmlLocator.role("tooltip")).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  const MenuMsg = UiSchema.TaggedEnum({
    Close: {},
    CloseSub: {},
    Open: {},
    OpenSub: { value: Schema.String },
    Select: { value: Schema.String },
  });

  const MenuDemo = Html.component({
    message: MenuMsg,
    model: Schema.Struct({
      open: Schema.Boolean,
      picked: Schema.String,
      sub: Schema.NullOr(Schema.String),
    }),
    name: "MenuDemo",
  }).make({
    init: () => ({ open: false, picked: "none", sub: null }),
    update: {
      Close: ($) => $.evolve({ open: false, sub: null }),
      CloseSub: ($) => $.evolve({ sub: null }),
      Open: ($) => $.evolve({ open: true }),
      OpenSub: ($, { value }) => $.evolve({ sub: value }),
      Select: ($, { value }) => $.evolve({ open: false, picked: value, sub: null }),
    },
    view: (h, model) =>
      h.div.children(
        h.output.children(model.picked),
        uiDropdownMenu(h, {
          items: [
            { label: "Duplicate", shortcut: "D", value: "duplicate" },
            { checked: true, label: "List", radioGroup: "layout", value: "list" },
            { checked: false, label: "Board", radioGroup: "layout", value: "board" },
            {
              label: "Move to",
              separatorBefore: true,
              submenu: [
                { label: "Drafts", value: "move:drafts" },
                { label: "Archive", value: "move:archive" },
              ],
              value: "move",
            },
          ],
          key: "menu",
          onClose: () => MenuMsg.Close(),
          onOpen: () => MenuMsg.Open(),
          onSelect: (value) => MenuMsg.Select({ value }),
          onSubmenuClose: () => MenuMsg.CloseSub(),
          onSubmenuOpen: (value) => MenuMsg.OpenSub({ value }),
          open: model.open,
          submenuOpen: model.sub,
          trigger: "Actions",
        }),
      ),
  });

  it.effect(
    "a dropdown opened from the keyboard highlights its first item, and Escape closes it",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(MenuDemo, {});
        const trigger = HtmlLocator.role("button", { name: "Actions" });

        yield* play.focus(trigger);
        yield* play.press("ArrowDown");
        yield* play
          .expect(HtmlLocator.role("menuitem", { name: /^Duplicate/u }))
          .toHaveAttribute("data-highlighted", "");

        yield* play.keydown(HtmlLocator.role("menu"), "Escape");
        yield* play.expect(HtmlLocator.role("menu")).toBeAbsent();
        yield* play.expect(trigger).toHaveAttribute("aria-expanded", "false");
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("a dropdown draws radio items in a group and picks from its submenu", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MenuDemo, {});

      yield* play.click(HtmlLocator.role("button", { name: "Actions" }));
      yield* play
        .expect(HtmlLocator.role("menuitemradio", { name: "List" }))
        .toHaveAttribute("aria-checked", "true");
      yield* play
        .expect(HtmlLocator.role("menuitemradio", { name: "Board" }))
        .toHaveAttribute("aria-checked", "false");
      yield* play.expect(HtmlLocator.role("group")).toExist();

      yield* play.keydown(HtmlLocator.role("menuitem", { name: "Move to" }), "ArrowRight");
      yield* play.click(HtmlLocator.role("menuitem", { name: "Archive" }));
      yield* play.expect(Locator.tag("output")).toHaveText("move:archive");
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
    init: () => ({ open: false, value: "weekly" }),
    update: {
      Change: ($, { value }) => $.evolve({ open: false, value }),
      Close: ($) => $.evolve({ open: false }),
      Open: ($) => $.evolve({ open: true }),
    },
    view: (h, model) =>
      uiSelect(h, {
        ariaLabel: "Cadence",
        items: [
          { label: "Daily", value: "daily" },
          { label: "Weekly", value: "weekly" },
          { label: "Monthly", value: "monthly" },
        ],
        key: "cadence",
        onChange: (value) => SelectMsg.Change({ value }),
        onClose: () => SelectMsg.Close(),
        onOpen: () => SelectMsg.Open(),
        open: model.open,
        value: model.value,
      }),
  });

  it.effect("a select opens with the selected option highlighted, and Escape closes it", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SelectDemo, {});
      const trigger = HtmlLocator.role("combobox", { name: "Cadence" });

      yield* play.click(trigger);
      yield* play
        .expect(HtmlLocator.role("option", { name: "Weekly" }))
        .toHaveAttribute("data-highlighted", "");
      yield* play
        .expect(HtmlLocator.role("option", { name: "Daily" }))
        .toHaveAttribute("data-highlighted", false);

      yield* play.press("Escape");
      yield* play.expect(HtmlLocator.role("listbox")).toBeAbsent();
      yield* play.expect(trigger).toHaveAttribute("aria-expanded", "false");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "PopoverSelect inside IconPopover closes only itself on Escape, keeps sibling controls accessible, and exposes marked active state via aria-description",
    () =>
      Effect.gen(function* () {
        const DisplayMsg = UiSchema.TaggedEnum({
          ClosedPopover: {},
          OpenedPopover: {},
          PickedOrder: { value: Schema.String },
          ToggledDirection: {},
        });

        const DisplayDemo = Html.component({
          message: DisplayMsg,
          model: Schema.Struct({
            direction: Schema.Literals(["asc", "desc"]),
            open: Schema.Boolean,
            order: Schema.String,
          }),
          name: "DisplayPopoverDemo",
        }).make({
          init: () => ({ direction: "desc" as const, open: false, order: "created" }),
          update: {
            ClosedPopover: ($) => $.evolve({ open: false }),
            OpenedPopover: ($) => $.evolve({ open: true }),
            PickedOrder: ($, { value }) => $.evolve({ order: value }),
            ToggledDirection: ($) =>
              $.evolve({ direction: (dir) => (dir === "desc" ? "asc" : "desc") }),
          },
          view: (h, model) => {
            const custom = model.order !== "created" || model.direction !== "desc";

            return h.div.children(
              IconPopover(h, {
                key: "display",
                onEmit: {
                  RequestedClose: () => DisplayMsg.ClosedPopover(),
                  RequestedOpen: () => DisplayMsg.OpenedPopover(),
                },
                props: {
                  label: "Display",
                  marked: custom,
                  markedLabel: "Custom display",
                  open: model.open,
                },
                slots: {
                  content: uiDisplayPopover(h, [
                    uiDisplayRow(h, {
                      control: [
                        PopoverSelect(h, {
                          key: "order-select",
                          onEmit: {
                            Picked: ({ value }) => DisplayMsg.PickedOrder({ value }),
                          },
                          props: {
                            ariaLabel: "Ordering",
                            items: [
                              { label: "Created", value: "created" },
                              { label: "Scheduled time", value: "scheduled" },
                            ],
                            value: model.order,
                          },
                        }),
                        uiDirectionToggle(h, {
                          ariaLabel:
                            model.direction === "asc" ? "Ascending order" : "Descending order",
                          direction: model.direction,
                          onToggle: DisplayMsg.ToggledDirection(),
                        }),
                      ],
                      label: "Ordering",
                    }),
                  ]),
                  icon: icon(h, SlidersHorizontal, "size-3.5"),
                },
              }),
              uiFilterChip(h, {
                label: "Channel",
                onRemove: DisplayMsg.ToggledDirection(),
                removeAriaLabel: "Remove the Channel filter",
                value: "Long synthetic channel label",
              }),
              uiFilterOption(h, {
                key: "opt-single",
                label: "Draft",
                mode: "single",
                onPress: DisplayMsg.ToggledDirection(),
                selected: true,
              }),
              uiFilterOption(h, {
                key: "opt-multi",
                label: "Mastodon",
                mode: "multiple",
                onPress: DisplayMsg.ToggledDirection(),
                selected: true,
              }),
            );
          },
        });

        const play = yield* HtmlPlay.make(DisplayDemo, {});
        const trigger = HtmlLocator.role("button", { name: "Display" });

        // At default display state, no marked indicator or aria-description.
        yield* play.expect(trigger).toHaveAttribute("aria-description", false);
        yield* play.expect(trigger).toHaveAttribute("data-marked", false);

        // Open Display popover, then open Ordering PopoverSelect.
        yield* play.click(trigger);
        yield* play.expect(Locator.attr("data-slot", "display-popover")).toExist();

        const orderSelect = HtmlLocator.role("combobox", { name: "Ordering" });
        const dirToggle = HtmlLocator.role("button", { name: "Descending order" });
        yield* play.click(orderSelect);
        yield* play.expect(HtmlLocator.role("listbox")).toExist();
        // Sibling direction toggle remains accessible (non-modal select never hides it).
        yield* play.expect(dirToggle).toExist();
        yield* play.expect(dirToggle).toHaveAttribute("aria-hidden", false);

        // Escape inside the select closes ONLY the select, keeping the popover open.
        yield* play.press("Escape");
        yield* play.expect(HtmlLocator.role("listbox")).toBeAbsent();
        yield* play.expect(Locator.attr("data-slot", "display-popover")).toExist();

        // Pick an option in the select -> closes select, keeps popover open, marks trigger.
        yield* play.click(orderSelect);
        yield* play.click(HtmlLocator.role("option", { name: "Scheduled time" }));
        yield* play.expect(HtmlLocator.role("listbox")).toBeAbsent();
        yield* play.expect(Locator.attr("data-slot", "display-popover")).toExist();
        yield* play.expect(trigger).toHaveAttribute("aria-description", "Custom display");
        yield* play.expect(trigger).toHaveAttribute("data-marked", "");

        // Sibling direction toggle flips direction while popover stays open.
        yield* play.click(dirToggle);
        yield* play.expect(HtmlLocator.role("button", { name: "Ascending order" })).toExist();

        // Toggling the trigger closes the popover (real-browser outside-click & Escape unwinding
        // run in packages/peal-e2e/tests/overlay-focus.e2e.ts because TestHost runs no onMount).
        yield* play.click(trigger);
        yield* play.expect(Locator.attr("data-slot", "display-popover")).toBeAbsent();

        // Filter option modes distinguish checkmark (single) vs checkbox (multiple).
        yield* play
          .expect(
            Locator.inside(
              HtmlLocator.role("button", { name: "Draft" }),
              Locator.attr("data-slot", "filter-option-check"),
            ),
          )
          .toExist();
        yield* play
          .expect(
            Locator.inside(
              HtmlLocator.role("button", { name: "Mastodon" }),
              Locator.attr("data-slot", "filter-option-checkbox"),
            ),
          )
          .toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "PopoverSelect omits colliding max-w-full, IconPopover avoids duplicate w-72/p-3, and uiFilterPopover uses a single scrollable body without nested section scrollers",
    () =>
      Effect.gen(function* () {
        const Msg = UiSchema.TaggedEnum({
          Noop: {},
        });
        const Demo = Html.component({
          message: Msg,
          model: Schema.Struct({}),
          name: "PopoverLayoutInvariantsDemo",
        }).make({
          init: () => ({}),
          update: {
            Noop: ($) => $.model,
          },
          view: (h) =>
            h.div.children(
              IconPopover(h, {
                key: "demo-display",
                onEmit: {
                  RequestedClose: () => Msg.Noop(),
                  RequestedOpen: () => Msg.Noop(),
                },
                props: { label: "Display", open: true },
                slots: {
                  content: uiDisplayPopover(h, [
                    uiDisplayRow(h, {
                      control: PopoverSelect(h, {
                        key: "compact-order",
                        onEmit: { Picked: () => Msg.Noop() },
                        props: {
                          ariaLabel: "Ordering",
                          items: [{ label: "Created", value: "created" }],
                          value: "created",
                        },
                      }),
                      label: "Ordering",
                    }),
                  ]),
                  icon: icon(h, SlidersHorizontal, "size-3.5"),
                },
              }),
              uiSelect(h, {
                ariaLabel: "Full width select",
                items: [{ label: "One", value: "one" }],
                key: "full-select",
                onChange: () => Msg.Noop(),
                onClose: () => Msg.Noop(),
                onOpen: () => Msg.Noop(),
                open: false,
                value: "one",
              }),
              uiFilterPopover(h, {
                footer: uiFilterPopoverFooter(h, {
                  label: "Clear filters",
                  onClear: Msg.Noop(),
                }),
                search: h.input.attr("type", "search"),
                sections: [
                  uiFilterSection(h, {
                    items: [
                      uiFilterOption(h, {
                        key: "s1",
                        label: "Scheduled",
                        mode: "single",
                        onPress: Msg.Noop(),
                        selected: false,
                      }),
                    ],
                    label: "Status",
                  }),
                  uiFilterSection(h, {
                    items: [
                      uiFilterOption(h, {
                        key: "c1",
                        label: "@northwind@mastodon.social",
                        mode: "multiple",
                        onPress: Msg.Noop(),
                        selected: false,
                      }),
                    ],
                    label: "Channel",
                  }),
                ],
              }),
              uiFilterPopover(h, {
                empty: h.p.attr("data-slot", "filter-empty").children("Nothing matches."),
                sections: [],
              }),
            ),
        });

        const play = yield* HtmlPlay.make(Demo, {});

        // PopoverSelect trigger emits max-w-40 and NEVER collides with max-w-full.
        yield* play
          .expect(HtmlLocator.role("combobox", { name: "Ordering" }))
          .toHaveAttribute("class", /^(?!.*\bmax-w-full\b).*\bmax-w-40\b.*$/u);

        // Default uiSelect trigger keeps max-w-full without max-w-40.
        yield* play
          .expect(HtmlLocator.role("combobox", { name: "Full width select" }))
          .toHaveAttribute("class", /^(?!.*\bmax-w-40\b).*\bmax-w-full\b.*$/u);

        // IconPopover popup does not duplicate w-72 or p-3 tokens.
        yield* play
          .expect(Locator.attr("data-slot", "popover-popup"))
          .toHaveAttribute(
            "class",
            /^(?!.*\bw-72\b.*\bw-72\b)(?!.*\bp-3\b.*\bp-3\b).*\bw-72\b.*\bp-3\b.*$/u,
          );

        // uiFilterPopover has a single scrollable body and zero nested scrollers on sections.
        const firstBody = Locator.make("first filter-popover-body", (root) => {
          const hit = Locator.all(root, Locator.attr("data-slot", "filter-popover-body"))[0];

          return hit === undefined ? [] : [hit];
        });
        yield* play.expect(firstBody).toHaveAttribute("class", /\boverflow-y-auto\b/u);

        const nestedSectionScroller = Locator.make("nested section scroller", (root) =>
          Locator.all(root, Locator.attr("data-slot", "filter-section-group")).filter((node) =>
            /(?:overflow-y-auto|max-h-)/u.test(node.attrs?.["class"] ?? ""),
          ),
        );
        yield* play.expect(nestedSectionScroller).toBeAbsent();

        // Empty filter popover renders its empty slot inside the body.
        yield* play.expect(Locator.attr("data-slot", "filter-empty")).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );
});
