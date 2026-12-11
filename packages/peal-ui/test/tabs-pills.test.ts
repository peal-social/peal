// Behaviour of the view tabs, segmented controls, tag pills, avatars and
// empty states (DESIGN.md, Tabs and segmented controls, Tags and avatars,
// Empty states): their roles, names and states, not their classes.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { uiTabs } from "../src/effect/overlays.ts";
import {
  uiAvatarEmpty,
  uiButton,
  uiEmptyState,
  uiTag,
  uiToggleGroup,
} from "../src/effect/primitives.ts";
import { uiViewBar, uiViewTabs } from "../src/effect/workspace/view-bar.ts";

const Msg = UiSchema.TaggedEnum({
  Cleared: {},
  Picked: { value: Schema.Array(Schema.String) },
  Viewed: { view: Schema.String },
});

const Demo = Html.component({
  message: Msg,
  model: Schema.Struct({
    cleared: Schema.Finite,
    picked: Schema.Array(Schema.String),
    view: Schema.String,
  }),
  name: "TabsPillsDemo",
}).make({
  init: () => ({ cleared: 0, picked: ["list"], view: "all" }),
  update: {
    Cleared: ($) => $.evolve({ cleared: (count) => count + 1 }),
    Picked: ($, { value }) => $.evolve({ picked: value }),
    Viewed: ($, { view }) => $.evolve({ view }),
  },
  view: (h, model) =>
    h.div.children(
      uiViewTabs(h, {
        ariaLabel: "Post views",
        tabs: [
          { label: "All posts", value: "all" },
          { label: "Drafts", value: "drafts" },
        ].map(({ label, value }) => ({
          current: model.view === value,
          href: `/acme/posts?view=${value}`,
          key: value,
          label,
          onSelect: Msg.Viewed({ view: value }),
        })),
      }),
      uiTabs(h, {
        ariaLabel: "Inbox lists",
        key: "inbox-lists",
        onChange: (view) => Msg.Viewed({ view }),
        panel: (active) => h.p.children(`Panel: ${active}`),
        tabs: [
          { label: "Comments", value: "all" },
          { label: "Reviews", value: "drafts" },
        ],
        value: model.view,
        variant: "segmented",
      }),
      uiToggleGroup(h, {
        ariaLabel: "Layout",
        items: [
          { label: "List", value: "list" },
          { label: "Board", value: "board" },
          { disabled: true, label: "Calendar", value: "calendar" },
        ],
        key: "layout",
        onChange: (value) => Msg.Picked({ value: [...value] }),
        value: model.picked,
      }),
      uiTag(h, {
        colour: "blue",
        label: "A very long label that the pill truncates at its widest",
      }),
      uiAvatarEmpty(h, { label: "No one assigned" }),
      uiEmptyState(h, {
        action: uiButton(h, { onPress: Msg.Cleared(), variant: "ghost" }).children("Clear filters"),
        description: "Try another channel.",
        illustration: h.span.attr("data-testid", "list-illustration").children("art"),
        title: "No comment matches these filters",
        variant: "list",
      }),
      uiEmptyState(h, {
        description: "Choose a conversation in the list.",
        illustration: h.span.attr("data-testid", "panel-illustration").children("art"),
        title: "Nothing open",
      }),
      h.output.attr("data-testid", "cleared").children(String(model.cleared)),
    ),
});

// A mouse click's payload: the primary button with no modifier key.
const plainClick = {
  alt: false,
  button: 0,
  ctrl: false,
  meta: false,
  pointerId: 1,
  pointerType: "mouse",
  shift: false,
  x: 0,
  y: 0,
} as const;

describe("tabs, segmented controls, tag pills, avatars and empty states", () => {
  it.effect(
    "leaves a modified or middle click on a view tab to the link and switches the view on a plain one",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(Demo, {});
        const drafts = HtmlLocator.role("link", { name: "Drafts" });

        for (const modifier of [
          { meta: true },
          { ctrl: true },
          { shift: true },
          { alt: true },
          { button: 1 },
        ]) {
          scene.fire(drafts, "click", { ...plainClick, ...modifier }).expectIgnored();
          // The browser follows the link (a new tab, a new window): the view stays.
          expect(scene.defaultPrevented, JSON.stringify(modifier)).toBe(false);
          scene.expect(drafts).toHaveAttribute("aria-current", false);
        }

        scene.fire(drafts, "click", plainClick);
        expect(scene.defaultPrevented).toBe(true);
        scene.expect(drafts).toHaveAttribute("aria-current", "page");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "marks the current view tab with aria-current and switches it in place on a click",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Demo, {});
        const all = HtmlLocator.role("link", { name: "All posts" });
        const drafts = HtmlLocator.role("link", { name: "Drafts" });

        yield* play.expect(HtmlLocator.role("navigation", { name: "Post views" })).toExist();
        yield* play.expect(all).toHaveAttribute("aria-current", "page");
        yield* play.expect(drafts).toHaveAttribute("href", "/acme/posts?view=drafts");
        yield* play.click(drafts);
        yield* play.expect(drafts).toHaveAttribute("aria-current", "page");
        yield* play.expect(all).toHaveAttribute("aria-current", false);
        // The segmented tabs switch their panel in place and follow the view.
        yield* play
          .expect(HtmlLocator.role("tab", { name: "Reviews" }))
          .toHaveAttribute("aria-selected", "true");
        yield* play.expect(Locator.text("Panel: drafts")).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("presses one segment at a time and skips a disabled one", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Demo, {});
      const list = HtmlLocator.role("button", { name: "List" });
      const board = HtmlLocator.role("button", { name: "Board" });

      yield* play.expect(HtmlLocator.role("group", { name: "Layout" })).toExist();
      yield* play.expect(list).toHaveAttribute("aria-pressed", "true");
      yield* play.click(board);
      yield* play.expect(board).toHaveAttribute("aria-pressed", "true");
      yield* play.expect(list).toHaveAttribute("aria-pressed", "false");
      yield* play
        .expect(HtmlLocator.role("button", { name: "Calendar" }))
        .toHaveAttribute("data-disabled");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("keeps a truncated tag's whole label once and names an empty avatar", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Demo, {});
      const label = "A very long label that the pill truncates at its widest";

      yield* play.expect(Locator.text(label)).toExist();
      // No title repeats the label to assistive technology.
      yield* play.expect(Locator.attr("title", label)).toBeAbsent();
      yield* play.expect(HtmlLocator.role("img", { name: "No one assigned" })).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("draws no illustration in a list empty state and keeps every text in a panel", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Demo, {});

      yield* play.expect(Locator.testId("list-illustration")).toBeAbsent();
      // A list's line is still a heading, for heading navigation.
      yield* play
        .expect(HtmlLocator.role("heading", { name: "No comment matches these filters" }))
        .toExist();
      yield* play.expect(Locator.text("Try another channel.")).toExist();
      yield* play.click(HtmlLocator.role("button", { name: "Clear filters" }));
      yield* play.expect(Locator.testId("cleared")).toHaveText("1");
      yield* play.expect(Locator.testId("panel-illustration")).toExist();
      yield* play.expect(HtmlLocator.role("heading", { name: "Nothing open" })).toExist();
      // The description stays in the panel, under the line.
      yield* play.expect(Locator.text("Choose a conversation in the list.")).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "uiToggleGroup keeps single-select items pressed on re-click by default, while disallowEmpty: false and multiple: true allow empty",
    () =>
      Effect.gen(function* () {
        const GroupMsg = UiSchema.TaggedEnum({
          ChangedAllowEmpty: { value: Schema.Array(Schema.String) },
          ChangedMulti: { value: Schema.Array(Schema.String) },
          ChangedSingle: { value: Schema.Array(Schema.String) },
        });
        const GroupDemo = Html.component({
          message: GroupMsg,
          model: Schema.Struct({
            allowEmpty: Schema.Array(Schema.String),
            allowEmptyEmits: Schema.Finite,
            multi: Schema.Array(Schema.String),
            single: Schema.Array(Schema.String),
            singleEmits: Schema.Finite,
          }),
          name: "ToggleGroupDisallowEmptyDemo",
        }).make({
          init: () => ({
            allowEmpty: ["b"],
            allowEmptyEmits: 0,
            multi: ["x"],
            single: ["b"],
            singleEmits: 0,
          }),
          update: {
            ChangedAllowEmpty: ($, { value }) =>
              $.evolve({ allowEmpty: value, allowEmptyEmits: (n) => n + 1 }),
            ChangedMulti: ($, { value }) => $.evolve({ multi: value }),
            ChangedSingle: ($, { value }) => $.evolve({ single: value, singleEmits: (n) => n + 1 }),
          },
          view: (h, model) =>
            h.div.children(
              uiToggleGroup(h, {
                ariaLabel: "Single default",
                items: [
                  { label: "Alpha", value: "a" },
                  { label: "Beta", value: "b" },
                ],
                key: "single-default",
                onChange: (value) => GroupMsg.ChangedSingle({ value: [...value] }),
                value: model.single,
              }),
              uiToggleGroup(h, {
                ariaLabel: "Single allow empty",
                disallowEmpty: false,
                items: [
                  { label: "One", value: "a" },
                  { label: "Two", value: "b" },
                ],
                key: "single-allow-empty",
                onChange: (value) => GroupMsg.ChangedAllowEmpty({ value: [...value] }),
                value: model.allowEmpty,
              }),
              uiToggleGroup(h, {
                ariaLabel: "Multi select",
                items: [
                  { label: "Ex", value: "x" },
                  { label: "Why", value: "y" },
                ],
                key: "multi-select",
                multiple: true,
                onChange: (value) => GroupMsg.ChangedMulti({ value: [...value] }),
                value: model.multi,
              }),
              h.output.attr("data-testid", "single-emits").children(String(model.singleEmits)),
              h.output
                .attr("data-testid", "allow-empty-emits")
                .children(String(model.allowEmptyEmits)),
              h.output.attr("data-testid", "multi-value").children(model.multi.join(",")),
            ),
        });

        const play = yield* HtmlPlay.make(GroupDemo, {});
        const beta = HtmlLocator.role("button", { name: "Beta" });
        const two = HtmlLocator.role("button", { name: "Two" });
        const ex = HtmlLocator.role("button", { name: "Ex" });
        const why = HtmlLocator.role("button", { name: "Why" });

        // Re-clicking active single-select item stays pressed and emits nothing.
        yield* play.expect(beta).toHaveAttribute("aria-pressed", "true");
        yield* play.click(beta);
        yield* play.expect(beta).toHaveAttribute("aria-pressed", "true");
        yield* play.expect(Locator.testId("single-emits")).toHaveText("0");

        // Switching to another item still works normally.
        yield* play.click(HtmlLocator.role("button", { name: "Alpha" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Alpha" }))
          .toHaveAttribute("aria-pressed", "true");
        yield* play.expect(beta).toHaveAttribute("aria-pressed", "false");
        yield* play.expect(Locator.testId("single-emits")).toHaveText("1");

        // Opting into disallowEmpty: false allows deselecting to empty.
        yield* play.expect(two).toHaveAttribute("aria-pressed", "true");
        yield* play.click(two);
        yield* play.expect(two).toHaveAttribute("aria-pressed", "false");
        yield* play.expect(Locator.testId("allow-empty-emits")).toHaveText("1");

        // Multiple-select allows adding and toggling all items off to empty.
        yield* play.click(why);
        yield* play.expect(Locator.testId("multi-value")).toHaveText("x,y");
        yield* play.click(ex);
        yield* play.click(why);
        yield* play.expect(Locator.testId("multi-value")).toHaveText("");
        yield* play.expect(ex).toHaveAttribute("aria-pressed", "false");
        yield* play.expect(why).toHaveAttribute("aria-pressed", "false");
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "uiViewTabs variant segmented renders a single-line link strip and uiViewBar separates tabs, start, and end slots",
    () =>
      Effect.gen(function* () {
        const SegMsg = UiSchema.TaggedEnum({
          Switched: { view: Schema.String },
        });
        const SegDemo = Html.component({
          message: SegMsg,
          model: Schema.String,
          name: "SegmentedViewTabsDemo",
        }).make({
          init: () => "comments",
          update: {
            Switched: ($, { view }) => $.set(view),
          },
          view: (h, active) =>
            uiViewBar(h, {
              left: h.span.children("Search slot"),
              right: h.span.children("End slot"),
              tabs: uiViewTabs(h, {
                ariaLabel: "Inbox lists",
                tabs: [
                  { count: 3, key: "comments", label: "Comments" },
                  { key: "reviews", label: "Reviews" },
                  { count: 1, key: "messages", label: "Messages" },
                ].map((tab) => ({
                  ...(tab.count !== undefined ? { count: tab.count } : {}),
                  current: active === tab.key,
                  href: `/acme/inbox?view=${tab.key}`,
                  key: tab.key,
                  label: tab.label,
                  onSelect: SegMsg.Switched({ view: tab.key }),
                })),
                variant: "segmented",
              }),
            }),
        });

        const scene = yield* HtmlScene.make(SegDemo, {});

        scene.expect(Locator.attr("data-slot", "view-bar-tabs")).toExist();
        scene.expect(Locator.attr("data-slot", "view-bar-start")).toExist();
        scene.expect(Locator.attr("data-slot", "view-bar-end")).toExist();
        scene
          .expect(Locator.attr("data-slot", "view-tabs"))
          .toHaveAttribute("data-variant", "segmented");

        const comments = HtmlLocator.role("link", { name: "Comments 3" });
        const messages = HtmlLocator.role("link", { name: "Messages 1" });

        scene.expect(comments).toHaveAttribute("aria-current", "page");
        scene.fire(messages, "click", { ...plainClick, meta: true }).expectIgnored();
        scene.expect(comments).toHaveAttribute("aria-current", "page");
        scene.fire(messages, "click", plainClick);
        scene.expect(messages).toHaveAttribute("aria-current", "page");
      }),
  );
});
