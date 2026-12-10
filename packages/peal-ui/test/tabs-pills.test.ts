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
import { uiViewTabs } from "../src/effect/workspace/view-bar.ts";

const Msg = UiSchema.TaggedEnum({
  Cleared: {},
  Picked: { value: Schema.Array(Schema.String) },
  Viewed: { view: Schema.String },
});

const Demo = Html.component({
  message: Msg,
  model: Schema.Struct({
    cleared: Schema.Number,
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
});
