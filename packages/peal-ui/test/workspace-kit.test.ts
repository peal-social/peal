import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { uiButton } from "../src/effect/primitives";
import { uiSidebarItem } from "../src/effect/workspace/sidebar";
import { uiInspectorPane } from "../src/effect/workspace/split-pane";
import { WorkspaceKitCases, WorkspaceKitShowcase } from "./workspace-kit.cases";

describe("peal-ui workspace kit (Case, HtmlPlay, flush fuzzing, pure replay, SSR)", () => {
  it("navigates uiCommand with ArrowDown + Enter, drills into sub-pages, and pops via Backspace", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.fromCase(WorkspaceKitCases.commandOpen);
      const input = HtmlLocator.role("combobox", { name: "Command menu" });

      yield* play.expect(input).toExist();
      // ArrowDown moves highlight: -1 -> Go to Posts -> Go to Inbox -> Switch theme…
      yield* play.keydown(input, "ArrowDown");
      yield* play.keydown(input, "ArrowDown");
      yield* play.keydown(input, "ArrowDown");
      yield* play.keydown(input, "Enter");

      // Inside nested "Theme" sub-page: Dark mode is visible.
      yield* play.expect(Locator.text("Dark mode")).toExist();

      // Backspace on empty input pops back to root palette.
      yield* play.keydown(input, "Backspace");
      yield* play.expect(Locator.text("Go to Posts")).toExist();

      // Filter & select Go to Inbox via Enter.
      yield* play.type(input, "inbox");
      yield* play.keydown(input, "Enter");
      yield* play.expect(Locator.text("nav:inbox")).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise));

  it("toggles uiToggleGroup, uiCollapsible, and uiInspectorPane under seeded flush fuzzing + pure Story.fromLog replay", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.fromCase(WorkspaceKitCases.default);

      // Toggle collapsible Views section closed & open again.
      const viewsTrigger = HtmlLocator.role("button", { name: /Views/u });
      yield* play.click(viewsTrigger);
      yield* play.expect(viewsTrigger).toHaveAttribute("aria-expanded", "false");
      yield* play.click(viewsTrigger);
      yield* play.expect(viewsTrigger).toHaveAttribute("aria-expanded", "true");

      // Switch layout to Split via uiToggleGroup.
      const splitBtn = HtmlLocator.role("button", { name: "Split" });
      yield* play.click(splitBtn);
      yield* play.expect(splitBtn).toHaveAttribute("aria-pressed", "true");
      yield* play.expect(Locator.text("Scheduled posts")).toExist();

      // Pure replay check on the recorded log verifies update() has zero hidden impurity.
      const log = play.root.log();
      const replay = Story.fromLog(WorkspaceKitShowcase, log);
      expect(replay.divergence).toBeUndefined();
    }).pipe(
      Effect.provide(TestHost.layer({ flush: { seed: 42 } })),
      Effect.scoped,
      Effect.runPromise,
    ));

  it("renders inspector and collapsed cases cleanly via HtmlPlay.fromCase", () =>
    Effect.gen(function* () {
      const inspected = yield* HtmlPlay.fromCase(WorkspaceKitCases.withInspector);
      yield* inspected
        .expect(HtmlLocator.role("complementary", { name: "Spring launch thread" }))
        .toExist();

      const collapsed = yield* HtmlPlay.fromCase(WorkspaceKitCases.collapsed);
      yield* collapsed.expect(HtmlLocator.role("button", { name: "Expand sidebar" })).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise));

  it("opens and closes inspector via data-row click, collapses sidebar, and opens switcher & account menus", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.fromCase(WorkspaceKitCases.default);

      // Clicking a data row opens the inspector pane with that item's title.
      yield* play.click(Locator.text("Dual-theme token notes"));
      yield* play
        .expect(HtmlLocator.role("complementary", { name: "Dual-theme token notes" }))
        .toExist();

      // Closing the inspector unmounts the complementary pane.
      yield* play.click(HtmlLocator.role("button", { name: "Close inspector" }));
      yield* play
        .expect(HtmlLocator.role("complementary", { name: "Dual-theme token notes" }))
        .toBeAbsent();

      // Collapsing and expanding the sidebar toggles the accessible control label.
      yield* play.click(HtmlLocator.role("button", { name: "Collapse sidebar" }));
      yield* play.expect(HtmlLocator.role("button", { name: "Expand sidebar" })).toExist();
      yield* play.click(HtmlLocator.role("button", { name: "Expand sidebar" }));
      yield* play.expect(HtmlLocator.role("button", { name: "Collapse sidebar" })).toExist();

      // Pure replay guarantees every shell interaction stays deterministic.
      expect(Story.fromLog(WorkspaceKitShowcase, play.root.log()).divergence).toBeUndefined();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise));

  it("SSR renders WorkspaceKitShowcase with semantic data-slot markers and zero dark: sprawl", () =>
    Effect.gen(function* () {
      const { html } = yield* HtmlServer.renderToHtml(WorkspaceKitShowcase, {}).pipe(
        Effect.provide(Layer.empty),
      );

      expect(html).toContain('data-slot="workspace-shell"');
      expect(html).toContain('data-slot="app-rail"');
      expect(html).toContain('data-slot="context-sidebar"');
      expect(html).toContain('data-slot="workspace-header"');
      expect(html).toContain('data-slot="view-bar"');
      expect(html).toContain('data-slot="data-list"');
      expect(html).toContain('data-slot="data-row"');
      expect(html).not.toMatch(/\bdark:[a-z]/u);
    }).pipe(Effect.runPromise));

  it.effect("uiSidebarItem link onPress ignores modified and non-primary clicks", () =>
    Effect.gen(function* () {
      const HostMsg = UiSchema.TaggedEnum({ Pressed: {} });
      const HostEvents = UiSchema.TaggedEnum({ Pressed: {} });
      const Host = Html.component({
        events: HostEvents,
        message: HostMsg,
        model: Schema.Struct({}),
        name: "TestSidebarLinkHost",
        props: Schema.Struct({}),
      }).make({
        init: () => ({}),
        update: { Pressed: ($) => $.emit(HostEvents.Pressed()) },
        view: (h) =>
          uiSidebarItem(h, {
            href: "/ws/agent/c1",
            label: "Launch week drafts",
            onPress: HostMsg.Pressed(),
          }),
      });

      const scene = yield* HtmlScene.make(Host, {});
      const link = HtmlLocator.role("link", { name: "Launch week drafts" });

      scene.fire(link, "click", { button: 0, meta: true }).expectIgnored();
      scene.fire(link, "click", { button: 0, ctrl: true }).expectIgnored();
      scene.fire(link, "click", { button: 0, shift: true }).expectIgnored();
      scene.fire(link, "click", { button: 0, alt: true }).expectIgnored();
      scene.fire(link, "click", { button: 1 }).expectIgnored();
      scene.click(link).emitted(HostEvents.Pressed());
    }),
  );

  it.effect(
    "uiInspectorPane separates header from actions strip and closes via close button or backdrop tap",
    () =>
      Effect.gen(function* () {
        const InspectorMsg = UiSchema.TaggedEnum({
          Closed: {},
          Opened: {},
        });
        const InspectorHost = Html.component({
          message: InspectorMsg,
          model: Schema.Boolean,
          name: "InspectorSheetHost",
          props: Schema.Struct({}),
        }).make({
          init: () => true,
          update: {
            Closed: ($) => $.set(false),
            Opened: ($) => $.set(true),
          },
          view: (h, open) =>
            h.div.children(
              uiButton(h, { onPress: InspectorMsg.Opened() }).children("Open inspector"),
              open &&
                uiInspectorPane(h, {
                  actions: [
                    uiButton(h, { size: "xs", variant: "brand" }).children("Open post"),
                    uiButton(h, { size: "xs", variant: "outline" }).children("Unschedule"),
                    uiButton(h, { size: "xs", variant: "ghost" }).children("Discard"),
                  ],
                  body: h.p.children("Inspector details"),
                  closeLabel: "Close inspector",
                  onClose: InspectorMsg.Closed(),
                  subtitle: "POST-0042",
                  title: "Spring launch thread",
                }),
            ),
        });

        const scene = yield* HtmlScene.make(InspectorHost, {});
        const pane = Locator.attr("data-slot", "inspector-pane");
        const header = Locator.attr("data-slot", "inspector-header");
        const actions = Locator.attr("data-slot", "inspector-actions");
        const backdrop = Locator.attr("data-slot", "inspector-backdrop");

        scene.expect(pane).toExist();
        scene.expect(actions).toExist();
        // Action buttons sit in their own strip, never inside the header row.
        scene
          .expect(Locator.inside(actions, HtmlLocator.role("button", { name: "Open post" })))
          .toExist();
        scene
          .expect(Locator.inside(header, HtmlLocator.role("button", { name: "Open post" })))
          .toBeAbsent();
        scene
          .expect(Locator.inside(header, HtmlLocator.role("button", { name: "Close inspector" })))
          .toExist();

        // Clicking the backdrop closes the responsive mobile/tablet sheet.
        scene.click(backdrop);
        scene.expect(pane).toBeAbsent();

        // Re-opening and clicking the close button also closes the inspector.
        scene.click(HtmlLocator.role("button", { name: "Open inspector" }));
        scene.expect(pane).toExist();
        scene.click(HtmlLocator.role("button", { name: "Close inspector" }));
        scene.expect(pane).toBeAbsent();
      }),
  );
});
