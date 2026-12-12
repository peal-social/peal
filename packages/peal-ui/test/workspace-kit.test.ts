import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { PenSquare } from "lucide";
import { uiButton } from "../src/effect/primitives";
import { uiDataList, uiDataRow } from "../src/effect/workspace/data-list";
import { uiQuickAction, uiQuickActions } from "../src/effect/workspace/home-page";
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
    "uiInspectorPane renders inline aside on desktop (>= 1024px) with separate actions strip and close button",
    () =>
      Effect.gen(function* () {
        const InspectorMsg = UiSchema.TaggedEnum({
          Closed: {},
          Opened: {},
        });
        const InspectorHost = Html.component({
          message: InspectorMsg,
          model: Schema.Boolean,
          name: "InspectorDesktopHost",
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

        const play = yield* HtmlPlay.make(InspectorHost, {});
        const pane = HtmlLocator.role("complementary", { name: "Spring launch thread" });
        const header = Locator.attr("data-slot", "inspector-header");
        const actions = Locator.attr("data-slot", "inspector-actions");

        yield* play.expect(pane).toExist();
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Spring launch thread" }))
          .toBeAbsent();
        yield* play.expect(actions).toExist();
        // Action buttons sit in their own strip, never inside the header row.
        yield* play
          .expect(Locator.inside(actions, HtmlLocator.role("button", { name: "Open post" })))
          .toExist();
        yield* play
          .expect(Locator.inside(header, HtmlLocator.role("button", { name: "Open post" })))
          .toBeAbsent();
        yield* play
          .expect(Locator.inside(header, HtmlLocator.role("button", { name: "Close inspector" })))
          .toExist();

        // Clicking the close button closes the desktop inspector.
        yield* play.click(HtmlLocator.role("button", { name: "Close inspector" }));
        yield* play.expect(pane).toBeAbsent();

        // Re-opening restores the inspector cleanly.
        yield* play.click(HtmlLocator.role("button", { name: "Open inspector" }));
        yield* play.expect(pane).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "uiInspectorPane renders a modal Drawer bottom sheet below 1024px, gates backdrop dismissal on onClose, and handles viewport crossings",
    () =>
      Effect.gen(function* () {
        let wideMatches = false;
        const listeners = new Set<(event: MediaQueryListEvent) => void>();
        const originalMatchMedia = globalThis.matchMedia;

        const setWide = (wide: boolean) => {
          wideMatches = wide;
          const event = { matches: wide, media: "(min-width: 1024px)" } as MediaQueryListEvent;

          for (const listener of listeners) {
            listener(event);
          }
        };

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            Object.defineProperty(globalThis, "matchMedia", {
              configurable: true,
              value: (query: string) => ({
                addEventListener: (_type: string, fn: (event: MediaQueryListEvent) => void) => {
                  listeners.add(fn);
                },
                get matches() {
                  return wideMatches;
                },
                media: query,
                removeEventListener: (_type: string, fn: (event: MediaQueryListEvent) => void) => {
                  listeners.delete(fn);
                },
              }),
              writable: true,
            });
          }),
          () =>
            Effect.sync(() => {
              Object.defineProperty(globalThis, "matchMedia", {
                configurable: true,
                value: originalMatchMedia,
                writable: true,
              });
            }),
        );

        const SheetMsg = UiSchema.TaggedEnum({
          Closed: {},
          Opened: {},
          ToggledDismissible: {},
        });
        const SheetHost = Html.component({
          message: SheetMsg,
          model: Schema.Struct({
            dismissible: Schema.Boolean,
            open: Schema.Boolean,
          }),
          name: "InspectorSheetResponsiveHost",
          props: Schema.Struct({}),
        }).make({
          init: () => ({ dismissible: true, open: true }),
          update: {
            Closed: ($) => $.evolve({ open: false }),
            Opened: ($) => $.evolve({ open: true }),
            ToggledDismissible: ($) => $.evolve({ dismissible: (v) => !v }),
          },
          view: (h, model) =>
            h.div.children(
              uiButton(h, { onPress: SheetMsg.Opened() }).children("Open inspector"),
              uiButton(h, { onPress: SheetMsg.ToggledDismissible() }).children(
                "Toggle dismissible",
              ),
              model.open &&
                uiInspectorPane(h, {
                  actions: uiButton(h, { size: "xs", variant: "brand" }).children("Open post"),
                  body: h.p.children("Inspector details"),
                  closeLabel: "Close inspector",
                  ...(model.dismissible ? { onClose: SheetMsg.Closed() } : {}),
                  subtitle: "POST-0042",
                  title: "Spring launch thread",
                }),
            ),
        });

        const play = yield* HtmlPlay.make(SheetHost, {});
        const dialog = HtmlLocator.role("dialog", { name: "Spring launch thread" });
        const aside = HtmlLocator.role("complementary", { name: "Spring launch thread" });
        const backdrop = Locator.attr("data-slot", "inspector-backdrop");

        // Below 1024px: modal Drawer bottom sheet with aria-modal="true" and data-side="bottom".
        yield* play.expect(dialog).toExist();
        yield* play.expect(dialog).toHaveAttribute("aria-modal", "true");
        yield* play.expect(dialog).toHaveAttribute("data-side", "bottom");
        yield* play.expect(aside).toBeAbsent();

        // Crossing >= 1024px switches cleanly to non-modal inline <aside> without closing.
        setWide(true);
        yield* play.expect(aside).toExist();
        yield* play.expect(dialog).toBeAbsent();

        // Crossing back < 1024px restores the modal bottom sheet.
        setWide(false);
        yield* play.expect(dialog).toExist();
        yield* play.expect(dialog).toHaveAttribute("aria-modal", "true");

        // Backdrop click dismisses when onClose is provided.
        yield* play.click(backdrop);
        yield* play.expect(dialog).toBeAbsent();

        // Re-open with onClose omitted: close button absent and backdrop tap does NOT dismiss.
        yield* play.click(HtmlLocator.role("button", { name: "Toggle dismissible" }));
        yield* play.click(HtmlLocator.role("button", { name: "Open inspector" }));
        yield* play.expect(dialog).toExist();
        yield* play.expect(HtmlLocator.role("button", { name: "Close inspector" })).toBeAbsent();
        yield* play.click(backdrop);
        yield* play.expect(dialog).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "uiDataRow renders dir=auto title, compactTimestamp beside full timestamp, and triggers onOpen cleanly",
    () =>
      Effect.gen(function* () {
        const RowMsg = UiSchema.TaggedEnum({ Opened: {} });
        const RowHost = Html.component({
          message: RowMsg,
          model: Schema.Finite,
          name: "CompactRowHost",
        }).make({
          init: () => 0,
          update: {
            Opened: ($) => $.set($.model + 1),
          },
          view: (h, count) =>
            h.div.children(
              h.span.attr("data-slot", "open-count").children(String(count)),
              uiDataList(h, {
                ariaLabel: "Posts",
                children: uiDataRow(h, {
                  compactTimestamp: "Dec 11",
                  identifier: "POST-A1B2",
                  onOpen: RowMsg.Opened(),
                  rowKey: "row-1",
                  timestamp: "Dec 11, 09:41 AM",
                  title: "Fresh sourdough from 7am",
                }),
              }),
            ),
        });

        const play = yield* HtmlPlay.make(RowHost, {});
        const title = Locator.attr("data-slot", "data-row-title");
        const compactDate = Locator.attr("data-slot", "data-row-date-compact");
        const date = Locator.attr("data-slot", "data-row-date");

        yield* play.expect(title).toHaveAttribute("dir", "auto");
        yield* play.expect(title).toHaveText("Fresh sourdough from 7am");
        yield* play.expect(compactDate).toHaveText("Dec 11");
        yield* play.expect(date).toHaveText("Dec 11, 09:41 AM");
        yield* play.click(title);
        yield* play.expect(Locator.attr("data-slot", "open-count")).toHaveText("1");
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it("uiQuickAction stacks its description in data-slot=quick-action-detail", () =>
    Effect.gen(function* () {
      const QuickHost = Html.component({
        message: UiSchema.TaggedEnum({}),
        model: Schema.Null,
        name: "QuickHost",
      }).make({
        init: () => null,
        update: {},
        view: (h) =>
          uiQuickActions(
            h,
            { label: "Quick actions" },
            uiQuickAction(h, {
              detail: "Draft it, schedule it or post it now.",
              href: "/ws/posts/new",
              icon: PenSquare,
              label: "New post",
            }),
          ),
      });

      const { html } = yield* HtmlServer.renderToHtml(QuickHost, {}).pipe(
        Effect.provide(Layer.empty),
      );

      expect(html).toContain('data-slot="quick-action"');
      expect(html).toContain('data-slot="quick-action-detail"');
      expect(html).toContain("Draft it, schedule it or post it now.");
    }).pipe(Effect.runPromise));
});
