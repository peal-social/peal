import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import {
  AppShell,
  PealActionMenu,
  PealAreaChart,
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealCodeBlock,
  PealCommandPalette,
  PealCopyButton,
  PealEmptyState,
  PealFilterSortBar,
  PealIdentitySettingsCard,
  PealInput,
  PealList,
  PealListItem,
  PealListRow,
  PealMeter,
  PealModal,
  PealMonthlyBars,
  PealPlatformIcon,
  PealSegmented,
  PealSelect,
  PealSettingsGroup,
  PealSettingsGroupItem,
  PealSettingsListCard,
  PealShadowBox,
  PealSwitch,
  PealTabs,
  PealTextarea,
  PealToastStack,
  PealWidgetContainer,
  PealWidgetLink,
  PealWidgetRow,
} from "../src/app/index.ts";
import type { PealNavId, PealSettingsNavId } from "../src/app/index.ts";
import {
  cn,
  cx,
  formatCompactCount,
  formatCurrencyMinorTotals,
  formatMinorCurrency,
  minorUnitsToInputString,
} from "../src/tokens/index.ts";

const makePointer = (overrides?: Partial<Html.PointerPayload>): Html.PointerPayload => ({
  alt: false,
  button: 0,
  ctrl: false,
  meta: false,
  pointerId: 1,
  pointerType: "mouse",
  shift: false,
  x: 10,
  y: 10,
  ...overrides,
});

describe("@peal/ui AppShell modifier-click and overlay accessibility", () => {
  const ShellMessage = UiSchema.TaggedEnum({
    Back: {},
    ClosedPopovers: {},
    Navigated: { id: Schema.String },
    NavigatedSettings: { id: Schema.String },
    Noop: {},
    ToggledMobile: {},
    ToggledWorkspaceMenu: {},
  });

  const ShellModel = Schema.Struct({
    backCount: Schema.Finite,
    mobileOpen: Schema.Boolean,
    navigatedTo: Schema.Array(Schema.String),
    sidebarMode: Schema.Literals(["workspace", "settings"]),
    workspaceMenuOpen: Schema.Boolean,
  });

  const ShellHarness = Html.component({
    message: ShellMessage,
    model: ShellModel,
    name: "ShellHarness",
    props: Schema.Struct({
      sidebarMode: Schema.Literals(["workspace", "settings"]),
    }),
  }).make({
    init: ($) => ({
      backCount: 0,
      mobileOpen: false,
      navigatedTo: [],
      sidebarMode: $.props.sidebarMode,
      workspaceMenuOpen: false,
    }),
    update: {
      Back: ($) => $.evolve({ backCount: $.model.backCount + 1 }),

      ClosedPopovers: ($) => $.evolve({ workspaceMenuOpen: false }),

      Navigated: ($, { id }) => $.evolve({ navigatedTo: [...$.model.navigatedTo, id] }),

      NavigatedSettings: ($, { id }) => $.evolve({ navigatedTo: [...$.model.navigatedTo, id] }),

      Noop: ($) => $.model,

      ToggledMobile: ($) => $.evolve({ mobileOpen: !$.model.mobileOpen }),

      ToggledWorkspaceMenu: ($) => $.evolve({ workspaceMenuOpen: !$.model.workspaceMenuOpen }),
    },
    view: (h, model) =>
      AppShell(h, {
        activeNav: "publish",
        activeSettingsNav: "general",
        activeWorkspace: {
          id: "ws_1",
          logoColor: "bg-zinc-900",
          logoInitials: "NS",
          name: "Northstar",
          planLabel: "Agency",
          slug: "northstar",
        },
        backToWorkspaceHref: "/northstar/publish",
        children: [
          h.p
            .attrs({
              "data-back-count": String(model.backCount),
              "data-nav-log": model.navigatedTo.join(","),
              "data-testid": "shell-status",
            })
            .children("Workspace body"),
        ],
        mobileMenuOpen: model.mobileOpen,
        navItems: [
          { href: "/northstar/publish", id: "publish", label: "Publish" },
          { href: "/northstar/media", id: "media", label: "Media" },
          { href: "/northstar/analytics", id: "analytics", label: "Analytics" },
          { href: "/northstar/ads", id: "ads", label: "Ads" },
          { href: "/northstar/settings", id: "settings", label: "Settings" },
        ],
        onBackToWorkspace: ShellMessage.Back(),
        onClosePopovers: ShellMessage.ClosedPopovers(),
        onCreateWorkspace: ShellMessage.Noop(),
        onNavigate: (id: PealNavId) => ShellMessage.Navigated({ id }),
        onNavigateSettings: (id: PealSettingsNavId) => ShellMessage.NavigatedSettings({ id }),
        onSelectWorkspace: () => ShellMessage.Noop(),
        onSignOut: ShellMessage.Noop(),
        onToggleMobileMenu: ShellMessage.ToggledMobile(),
        onToggleUserMenu: ShellMessage.Noop(),
        onToggleWorkspaceMenu: ShellMessage.ToggledWorkspaceMenu(),
        pageTitle: "Publish",
        settingsNavItems: [
          { group: "Workspace", href: "/northstar/settings", id: "general", label: "General" },
        ],
        sidebarMode: model.sidebarMode,
        user: {
          avatarInitials: "MC",
          email: "maya@northstar.example",
          name: "Maya Chen",
        },
        userMenuOpen: false,
        workspaceMenuOpen: model.workspaceMenuOpen,
        workspaces: [
          {
            id: "ws_1",
            logoColor: "bg-zinc-900",
            logoInitials: "NS",
            name: "Northstar",
            planLabel: "Agency",
            slug: "northstar",
          },
        ],
      }),
  });

  it.effect(
    "preserves browser Cmd/Ctrl/Shift/Alt/middle-click new-tab behavior on sidebar and back links",
    () =>
      Effect.gen(function* () {
        const workspaceScene = yield* HtmlScene.make(ShellHarness, { sidebarMode: "workspace" });
        const mediaLink = HtmlLocator.role("link", { name: "Media" });

        // Modifier clicks and middle-click must NOT preventDefault or trigger SPA navigation
        workspaceScene.fire(mediaLink, "click", makePointer({ meta: true })).expectIgnored();
        workspaceScene.fire(mediaLink, "click", makePointer({ ctrl: true })).expectIgnored();
        workspaceScene.fire(mediaLink, "click", makePointer({ shift: true })).expectIgnored();
        workspaceScene.fire(mediaLink, "click", makePointer({ alt: true })).expectIgnored();
        workspaceScene.fire(mediaLink, "click", makePointer({ button: 1 })).expectIgnored();
        workspaceScene.expect(Locator.testId("shell-status")).toHaveAttribute("data-nav-log", "");

        // Plain primary click triggers SPA navigation and cancels default browser reload
        workspaceScene.fire(mediaLink, "click", makePointer()).expectDefaultPrevented();
        workspaceScene
          .expect(Locator.testId("shell-status"))
          .toHaveAttribute("data-nav-log", "media");

        // Settings "Back to workspace" link follows the same modifier-aware contract
        const settingsScene = yield* HtmlScene.make(ShellHarness, { sidebarMode: "settings" });
        const backLink = HtmlLocator.role("link", { name: "Back to workspace" });

        settingsScene.fire(backLink, "click", makePointer({ meta: true })).expectIgnored();
        settingsScene.fire(backLink, "click", makePointer({ button: 1 })).expectIgnored();
        settingsScene
          .expect(Locator.testId("shell-status"))
          .toHaveAttribute("data-back-count", "0");

        settingsScene.fire(backLink, "click", makePointer()).expectDefaultPrevented();
        settingsScene
          .expect(Locator.testId("shell-status"))
          .toHaveAttribute("data-back-count", "1");
      }),
  );

  it.effect("keeps AppShell popover and drawer backdrops out of button Tab order", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ShellHarness, { sidebarMode: "workspace" });
      scene.click(HtmlLocator.role("button", { name: /Northstar/u }));
      scene.expect(HtmlLocator.role("menu", { name: "Workspaces and account" })).toExist();
      scene.expect(HtmlLocator.role("button", { name: "Close menu" })).toBeAbsent();

      scene.click(HtmlLocator.role("button", { name: "Open navigation menu" }));
      scene.expect(HtmlLocator.role("button", { name: "Close navigation drawer" })).toBeAbsent();
    }),
  );

  it.effect("closes AppShell workspace menu and mobile drawer on Escape", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ShellHarness, { sidebarMode: "workspace" });

      yield* play.click(HtmlLocator.role("button", { name: /Northstar/u }));
      assert.isTrue(play.root.model()?.workspaceMenuOpen);

      yield* play.keydown(HtmlLocator.role("button", { name: /Northstar/u }), "Escape");
      assert.isFalse(play.root.model()?.workspaceMenuOpen);

      yield* play.click(HtmlLocator.role("button", { name: "Open navigation menu" }));
      assert.isTrue(play.root.model()?.mobileOpen);

      yield* play.keydown(
        Locator.inside(
          HtmlLocator.role("complementary", { name: "Mobile navigation" }),
          HtmlLocator.role("button", { name: /Northstar/u }),
        ),
        "Escape",
      );
      assert.isFalse(play.root.model()?.mobileOpen);
    }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect("renders an AGPL-3.0 Corresponding Source link in the AppShell sidebar footer", () =>
    Effect.gen(function* () {
      const workspaceScene = yield* HtmlScene.make(ShellHarness, {
        sidebarMode: "workspace",
      });
      const workspaceSourceLink = HtmlLocator.role("link", {
        name: "AGPL-3.0 · Source",
      });
      workspaceScene
        .expect(workspaceSourceLink)
        .toHaveAttribute("href", "https://github.com/peal-social/peal");
      workspaceScene.expect(workspaceSourceLink).toHaveAttribute("target", "_blank");
      workspaceScene.expect(workspaceSourceLink).toHaveAttribute("rel", "noopener noreferrer");

      const settingsScene = yield* HtmlScene.make(ShellHarness, {
        sidebarMode: "settings",
      });
      settingsScene
        .expect(HtmlLocator.role("link", { name: "AGPL-3.0 · Source" }))
        .toHaveAttribute("href", "https://github.com/peal-social/peal");
    }),
  );
});

describe("@peal/ui PealCommandPalette keyboard navigation and ARIA", () => {
  const PaletteMessage = UiSchema.TaggedEnum({
    ChangedQuery: { query: Schema.String },
    Closed: {},
    Selected: { id: Schema.String },
  });

  const PaletteModel = Schema.Struct({
    closedCount: Schema.Finite,
    open: Schema.Boolean,
    query: Schema.String,
    selected: Schema.Array(Schema.String),
  });

  const PaletteHarness = Html.component({
    message: PaletteMessage,
    model: PaletteModel,
    name: "PaletteHarness",
  }).make({
    init: () => ({
      closedCount: 0,
      open: true,
      query: "",
      selected: [],
    }),
    update: {
      ChangedQuery: ($, { query }) => $.evolve({ query }),

      Closed: ($) => $.evolve({ closedCount: $.model.closedCount + 1, open: false }),

      Selected: ($, { id }) => $.evolve({ open: false, selected: [...$.model.selected, id] }),
    },
    view: (h, model) =>
      PealCommandPalette(h, {
        // Deliberately interleaved groups to verify visual group ordering matches ArrowDown order
        items: [
          {
            group: "Navigate",
            id: "nav-publish",
            label: "Publish",
            onSelect: PaletteMessage.Selected({ id: "nav-publish" }),
          },
          {
            group: "Actions",
            id: "act-new",
            label: "New post",
            onSelect: PaletteMessage.Selected({ id: "act-new" }),
          },
          {
            group: "Navigate",
            id: "nav-ads",
            label: "Ads",
            onSelect: PaletteMessage.Selected({ id: "nav-ads" }),
          },
        ],
        onChangeQuery: (query) => PaletteMessage.ChangedQuery({ query }),
        onClose: PaletteMessage.Closed(),
        open: model.open,
        query: model.query,
      }),
  });

  it.effect(
    "navigates grouped items with ArrowDown/ArrowUp/Home/End, executes on Enter, and resets highlight on filter",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PaletteHarness, {});
        const searchBox = HtmlLocator.role("combobox", { name: "Search commands and posts" });
        const publishOpt = HtmlLocator.role("option", { name: "Publish" });
        const adsOpt = HtmlLocator.role("option", { name: "Ads" });
        const newPostOpt = HtmlLocator.role("option", { name: "New post" });

        // Backdrop must NOT be a focusable <button>
        yield* play.expect(HtmlLocator.role("button", { name: "Close command menu" })).toBeAbsent();

        // Visual order is Navigate(Publish, Ads) -> Actions(New post)
        yield* play.expect(publishOpt).toHaveAttribute("aria-selected", "true");
        yield* play.expect(adsOpt).toHaveAttribute("aria-selected", "false");

        yield* play.keydown(searchBox, "ArrowDown");
        yield* play.expect(adsOpt).toHaveAttribute("aria-selected", "true");

        yield* play.keydown(searchBox, "End");
        yield* play.expect(newPostOpt).toHaveAttribute("aria-selected", "true");

        // Wraps from last back to first on ArrowDown
        yield* play.keydown(searchBox, "ArrowDown");
        yield* play.expect(publishOpt).toHaveAttribute("aria-selected", "true");

        // Wraps from first back to last on ArrowUp
        yield* play.keydown(searchBox, "ArrowUp");
        yield* play.expect(newPostOpt).toHaveAttribute("aria-selected", "true");

        yield* play.keydown(searchBox, "Home");
        yield* play.expect(publishOpt).toHaveAttribute("aria-selected", "true");

        // Filtering resets active highlight to the first matching result and Enter executes it
        yield* play.type(searchBox, "new");
        yield* play.expect(newPostOpt).toHaveAttribute("aria-selected", "true");
        yield* play.keydown(searchBox, "Enter");

        assert.deepStrictEqual(play.root.model()?.selected, ["act-new"]);
        assert.isFalse(play.root.model()?.open);
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect("handles empty filter Enter safely and closes on Escape", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(PaletteHarness, {});
      const searchBox = HtmlLocator.role("combobox", { name: "Search commands and posts" });

      yield* play.type(searchBox, "zzzz-nonexistent");
      yield* play.expect(Locator.text("No matching commands.")).toExist();
      yield* play.keydown(searchBox, "Enter");
      assert.deepStrictEqual(play.root.model()?.selected, []);
      assert.isTrue(play.root.model()?.open);

      yield* play.keydown(searchBox, "Escape");
      assert.isFalse(play.root.model()?.open);
      assert.equal(play.root.model()?.closedCount, 1);
    }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "bounds rendered options per group while searching all items and keeping keyboard wrap and ARIA in bounds",
    () =>
      Effect.gen(function* () {
        const LargePaletteHarness = Html.component({
          message: PaletteMessage,
          model: PaletteModel,
          name: "LargePaletteHarness",
        }).make({
          init: () => ({
            closedCount: 0,
            open: true,
            query: "",
            selected: [],
          }),
          update: {
            ChangedQuery: ($, { query }) => $.evolve({ query }),

            Closed: ($) => $.evolve({ closedCount: $.model.closedCount + 1, open: false }),

            Selected: ($, { id }) => $.evolve({ open: false, selected: [...$.model.selected, id] }),
          },
          view: (h, model) =>
            PealCommandPalette(h, {
              items: [
                {
                  group: "Navigate",
                  id: "nav-home",
                  label: "Overview",
                  onSelect: PaletteMessage.Selected({ id: "nav-home" }),
                },
                ...Array.from({ length: 200 }, (_, i) => ({
                  group: "Posts",
                  id: `post-${String(i)}`,
                  label: `Synthetic post ${String(i)}`,
                  onSelect: PaletteMessage.Selected({ id: `post-${String(i)}` }),
                })),
              ],
              onChangeQuery: (query) => PaletteMessage.ChangedQuery({ query }),
              onClose: PaletteMessage.Closed(),
              open: model.open,
              query: model.query,
            }),
        });

        const play = yield* HtmlPlay.make(LargePaletteHarness, {});
        const searchBox = HtmlLocator.role("combobox", { name: "Search commands and posts" });
        const allOptions = HtmlLocator.role("option");

        // 1 Navigate item + 50 capped Posts items = 51 options (not 201)
        yield* play.expect(allOptions).toHaveCount(51);
        yield* play.expect(HtmlLocator.role("option", { name: "Overview" })).toExist();
        yield* play.expect(HtmlLocator.role("option", { name: "Synthetic post 195" })).toBeAbsent();
        yield* play
          .expect(searchBox)
          .toHaveAttribute("aria-activedescendant", /-option-nav_19_home$/u);

        // Keyboard ArrowUp from first wraps cleanly to last bounded option (#49)
        yield* play.keydown(searchBox, "ArrowUp");
        yield* play
          .expect(HtmlLocator.role("option", { name: "Synthetic post 49" }))
          .toHaveAttribute("aria-selected", "true");
        yield* play
          .expect(searchBox)
          .toHaveAttribute("aria-activedescendant", /-option-post_19_49$/u);

        // ArrowDown from last bounded option wraps back to Overview; End jumps back to #49
        yield* play.keydown(searchBox, "ArrowDown");
        yield* play
          .expect(HtmlLocator.role("option", { name: "Overview" }))
          .toHaveAttribute("aria-selected", "true");
        yield* play.keydown(searchBox, "End");
        yield* play
          .expect(HtmlLocator.role("option", { name: "Synthetic post 49" }))
          .toHaveAttribute("aria-selected", "true");

        // A non-empty query matching >50 posts stays capped at 50 options with valid aria-activedescendant
        yield* play.type(searchBox, "synthetic post");
        yield* play.expect(allOptions).toHaveCount(50);
        yield* play
          .expect(searchBox)
          .toHaveAttribute("aria-activedescendant", /-option-post_19_0$/u);

        // Typing a query matching item #195 searches past the 50-item cap and selects it on Enter
        yield* play.type(searchBox, "post 195");
        const post195 = HtmlLocator.role("option", { name: "Synthetic post 195" });
        yield* play.expect(allOptions).toHaveCount(1);
        yield* play.expect(post195).toHaveAttribute("aria-selected", "true");
        yield* play
          .expect(searchBox)
          .toHaveAttribute("aria-activedescendant", /-option-post_19_195$/u);
        yield* play.keydown(searchBox, "Enter");

        assert.deepStrictEqual(play.root.model()?.selected, ["post-195"]);
        assert.isFalse(play.root.model()?.open);

        // When closed, combobox and option rows are not mounted
        yield* play.expect(searchBox).toBeAbsent();
        yield* play.expect(allOptions).toHaveCount(0);
      }).pipe(Effect.provide(TestHost.layer())),
  );
});

describe("@peal/ui PealModal, PealTabs, PealField, PealMeter, PealEmptyState, PealAreaChart, and PealIdentitySettingsCard", () => {
  const SimpleMessage = UiSchema.TaggedEnum({
    Closed: {},
    Noop: {},
    SelectedFile: { name: Schema.String },
    SelectedTab: { id: Schema.String },
  });

  it.effect(
    "PealModal links title/description ARIA, excludes backdrop button, and closes once",
    () =>
      Effect.gen(function* () {
        const ModalHarness = Html.component({
          message: SimpleMessage,
          model: Schema.Struct({ closeCount: Schema.Finite, open: Schema.Boolean }),
          name: "ModalHarness",
        }).make({
          init: () => ({ closeCount: 0, open: true }),
          update: {
            Closed: ($) => $.evolve({ closeCount: $.model.closeCount + 1, open: false }),

            Noop: ($) => $.model,

            SelectedFile: ($) => $.model,

            SelectedTab: ($) => $.model,
          },
          view: (h, model) =>
            PealModal(h, {
              children: [h.p.children("Body")],
              description: "Confirm action details.",
              onClose: SimpleMessage.Closed(),
              open: model.open,
              title: "Confirm delete",
            }),
        });

        const play = yield* HtmlPlay.make(ModalHarness, {});
        yield* play.expect(HtmlLocator.role("dialog", { name: "Confirm delete" })).toExist();
        yield* play
          .expect(HtmlLocator.role("button", { name: "Close Confirm delete" }))
          .toBeAbsent();

        yield* play.click(HtmlLocator.role("button", { name: "Close modal" }));
        assert.equal(play.root.model()?.closeCount, 1);
        assert.isFalse(play.root.model()?.open);
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect("PealTabs sets roving tabindex and switches tabs on click and arrow keys", () =>
    Effect.gen(function* () {
      const TabsHarness = Html.component({
        message: SimpleMessage,
        model: Schema.Struct({ active: Schema.String, selectCount: Schema.Finite }),
        name: "TabsHarness",
      }).make({
        init: () => ({ active: "one", selectCount: 0 }),
        update: {
          Closed: ($) => $.model,

          Noop: ($) => $.model,

          SelectedFile: ($) => $.model,

          SelectedTab: ($, { id }) =>
            $.evolve({ active: id, selectCount: $.model.selectCount + 1 }),
        },
        view: (h, model) =>
          PealTabs(h, {
            active: model.active,
            ariaLabel: "Sections",
            items: [
              { id: "one", label: "One" },
              { id: "two", label: "Two" },
              { id: "three", label: "Three" },
            ],
            onSelect: (id) => SimpleMessage.SelectedTab({ id }),
          }),
      });

      const play = yield* HtmlPlay.make(TabsHarness, {});
      const tabOne = HtmlLocator.role("tab", { name: "One" });
      const tabTwo = HtmlLocator.role("tab", { name: "Two" });

      yield* play.expect(tabOne).toHaveAttribute("tabindex", "0");
      yield* play.expect(tabTwo).toHaveAttribute("tabindex", "-1");

      yield* play.focus(tabOne);
      yield* play.keydown(tabOne, "ArrowRight");
      yield* play.expect(tabTwo).toBeFocused();

      yield* play.click(tabTwo);
      assert.equal(play.root.model()?.active, "two");
      assert.equal(play.root.model()?.selectCount, 1);
      yield* play.expect(tabTwo).toHaveAttribute("aria-selected", "true");
      yield* play.expect(tabTwo).toHaveAttribute("tabindex", "0");
      yield* play.expect(tabOne).toHaveAttribute("tabindex", "-1");
    }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "PealField links errors and hints via aria-describedby without disabled class clashes",
    () =>
      Effect.gen(function* () {
        const FieldHarness = Html.component({
          message: SimpleMessage,
          model: Schema.Null,
          name: "FieldHarness",
        }).make({
          init: () => null,
          update: {
            Closed: () => null,

            Noop: () => null,

            SelectedFile: () => null,

            SelectedTab: () => null,
          },
          view: (h) =>
            h.div.children(
              PealInput(h, {
                error: "Name is required",
                id: "ws-name",
                label: "Name",
                onInput: () => SimpleMessage.Noop(),
                value: "",
              }),
              PealInput(h, {
                disabled: true,
                hint: "Immutable workspace slug",
                id: "ws-slug",
                label: "Slug",
                onInput: () => SimpleMessage.Noop(),
                value: "northstar",
              }),
              PealTextarea(h, {
                error: "Too long",
                id: "post-copy",
                label: "Copy",
                onInput: () => SimpleMessage.Noop(),
                value: "hello",
              }),
            ),
        });

        const { html } = yield* HtmlServer.renderToHtml(FieldHarness, {});

        assert.include(html, 'id="ws-name"');
        assert.include(html, 'aria-describedby="ws-name-error"');
        assert.include(html, 'id="ws-name-error"');
        assert.include(html, 'aria-describedby="ws-slug-hint"');
        assert.include(html, 'id="ws-slug-hint"');
        assert.include(html, 'aria-describedby="post-copy-error"');
        assert.include(html, 'id="post-copy-error"');

        // Disabled input must not simultaneously carry enabled `bg-white` and disabled `bg-gray-50`
        const slugMatch = /<input[^>]*id="ws-slug"[^>]*>/u.exec(html);
        assert.isNotNull(slugMatch);
        assert.include(slugMatch[0], "bg-gray-50");
        assert.notInclude(slugMatch[0], "bg-white");
      }),
  );

  it.effect(
    "PealMeter stays amber at exact valid limit (100%) and turns red only when strictly over limit",
    () =>
      Effect.gen(function* () {
        const MeterHarness = Html.component({
          message: SimpleMessage,
          model: Schema.Null,
          name: "MeterHarness",
        }).make({
          init: () => null,
          update: {
            Closed: () => null,

            Noop: () => null,

            SelectedFile: () => null,

            SelectedTab: () => null,
          },
          view: (h) =>
            h.div.children(
              h.div
                .attr("data-case", "exact")
                .children(PealMeter(h, { key: "m-exact", label: "Exact", max: 280, value: 280 })),
              h.div
                .attr("data-case", "over")
                .children(PealMeter(h, { key: "m-over", label: "Over", max: 280, value: 281 })),
            ),
        });

        const { html } = yield* HtmlServer.renderToHtml(MeterHarness, {});
        const [exactPart, overPart] = html.split('data-case="over"');

        assert.isDefined(exactPart);
        assert.isDefined(overPart);
        assert.include(exactPart, "bg-amber-500");
        assert.notInclude(exactPart, "bg-red-500");
        assert.include(overPart, "bg-red-500");
      }),
  );

  it.effect(
    "PealEmptyState uses h2, PealAreaChart includes secondary series in aria-label, and cascade fixes hold",
    () =>
      Effect.gen(function* () {
        const VisualHarness = Html.component({
          message: SimpleMessage,
          model: Schema.Null,
          name: "VisualHarness",
        }).make({
          init: () => null,
          update: {
            Closed: () => null,

            Noop: () => null,

            SelectedFile: () => null,

            SelectedTab: () => null,
          },
          view: (h) =>
            h.div.children(
              PealEmptyState(h, {
                description: "Nothing scheduled yet.",
                title: "No posts yet",
              }),
              PealAreaChart(h, {
                idPrefix: "perf",
                onHoverPoint: () => SimpleMessage.Noop(),
                points: [{ label: "Dec 14", primary: 1200, secondary: 340 }],
                primaryLabel: "Peal",
                secondaryLabel: "Native",
                title: "Impressions",
              }),
              PealActionMenu(h, {
                ariaLabel: "Row actions",
                items: [{ id: "edit", label: "Edit", onSelect: SimpleMessage.Noop() }],
                onClose: SimpleMessage.Closed(),
                onToggle: SimpleMessage.Noop(),
                open: true,
              }),
              PealButton(h, {
                children: ["Delete"],
                shortcut: "⌘⌫",
                variant: "dangerSolid",
              }),
              PealButton(h, {
                children: ["Disabled"],
                disabled: true,
                shortcut: "⌘S",
                variant: "primary",
              }),
              PealSwitch(h, {
                checked: false,
                label: "Auto-sync",
                onToggle: () => SimpleMessage.Noop(),
              }),
              PealCodeBlock(h, {
                className: "border-0 bg-transparent p-0",
                code: '{"ok":true}',
                lang: "json",
              }),
              PealCodeBlock(h, {
                className: "rounded-md",
                code: '{"ok":true}',
                lang: "json",
                surface: "adaptive",
              }),
              PealFilterSortBar(h, {
                filters: [
                  {
                    id: "status",
                    label: "Status",
                    onChange: () => SimpleMessage.Noop(),
                    options: [{ label: "Draft", value: "draft" }],
                    value: "all",
                  },
                ],
                onBackFilterCategory: SimpleMessage.Noop(),
                onCloseMenu: SimpleMessage.Closed(),
                onOpenFilterCategory: () => SimpleMessage.Noop(),
                onToggleMenu: () => SimpleMessage.Noop(),
                openMenu: "filter",
              }),
            ),
        });

        const { html } = yield* HtmlServer.renderToHtml(VisualHarness, {});

        // PealEmptyState uses h2, never skips to h3
        assert.include(html, "<h2");
        assert.notInclude(html, "<h3");

        // PealAreaChart includes both primary and secondary series in scrubber aria-label
        assert.include(html, 'aria-label="Dec 14: Peal 1.2k, Native 340"');

        // PealActionMenu open trigger has no border-transparent vs border-border clash, and no backdrop button
        const menuTrigger = /<button[^>]*aria-label="Row actions"[^>]*>/u.exec(html);
        assert.isNotNull(menuTrigger);
        assert.include(menuTrigger[0], "border-border");
        assert.notInclude(menuTrigger[0], "border-transparent");
        assert.notInclude(html, 'aria-label="Close row actions"');
        assert.notInclude(html, 'aria-label="Close toolbar menu"');

        // PealButton dangerSolid shortcut badge keeps light text in dark mode (not dark:text-obsidian-800)
        assert.notInclude(html, "bg-white/20 text-white dark:text-obsidian-800");
        // Disabled primary shortcut badge does not clash bg-white/15 with bg-gray-200/80
        const disabledKbd = /<kbd[^>]*>⌘S<\/kbd>/u.exec(html);
        assert.isNotNull(disabledKbd);
        assert.include(disabledKbd[0], "bg-gray-200/80");
        assert.notInclude(disabledKbd[0], "bg-white/15");

        // Unchecked PealSwitch thumb stays light in dark mode (no dark:bg-obsidian-950 dark cutout)
        const switchThumb = /<span[^>]*data-unchecked[^>]*><\/span>/u.exec(html);
        assert.isNotNull(switchThumb);
        assert.include(switchThumb[0], "bg-white");
        assert.notInclude(switchThumb[0], "dark:bg-obsidian-950");

        // PealButton dangerSolid shortcut badge keeps light text in dark mode (not dark:text-obsidian-800)
        const dangerKbd = /<kbd[^>]*>⌘⌫<\/kbd>/u.exec(html);
        assert.isNotNull(dangerKbd);
        assert.include(dangerKbd[0], "text-white");
        assert.notInclude(dangerKbd[0], "dark:text-obsidian-800");

        // PealCodeBlock omits conflicting default box classes when caller overrides them
        const preMatches = [...html.matchAll(/<pre[^>]*>/gu)].map((match) => match[0]);
        assert.equal(preMatches.length, 2);
        const embeddedPre = preMatches[0] ?? "";
        assert.include(embeddedPre, "border-0 bg-transparent p-0");
        assert.notInclude(embeddedPre, "bg-zinc-950");
        assert.notInclude(embeddedPre, "p-4");
        assert.notInclude(embeddedPre, "border-border");

        const adaptivePre = preMatches[1] ?? "";
        assert.include(adaptivePre, "rounded-md");
        assert.notInclude(adaptivePre, "rounded-lg");
        assert.include(adaptivePre, "text-[11px]");
        assert.notInclude(adaptivePre, "text-xs");
      }),
  );

  it.effect(
    "PealIdentitySettingsCard ignores empty file-picker cancel and reports chosen filename",
    () =>
      Effect.gen(function* () {
        const IdentityHarness = Html.component({
          message: SimpleMessage,
          model: Schema.Struct({ files: Schema.Array(Schema.String) }),
          name: "IdentityHarness",
        }).make({
          init: () => ({ files: [] }),
          update: {
            Closed: ($) => $.model,

            Noop: ($) => $.model,

            SelectedFile: ($, { name }) => $.evolve({ files: [...$.model.files, name] }),

            SelectedTab: ($) => $.model,
          },
          view: (h) =>
            PealIdentitySettingsCard(h, {
              description: "Workspace identity",
              dirty: false,
              footerHint: "Saved atomically.",
              idCopied: false,
              idCopyAriaLabel: "Copy ID",
              idFieldId: "ws-id",
              idHint: "Public identifier",
              idLabel: "Workspace ID",
              idValue: "ws_northstar",
              mediaControls: [],
              mediaDescription: "Displayed in switcher",
              mediaEditAriaLabel: "Change logo",
              mediaLabel: "Logo",
              mediaMenuOpen: true,
              mediaPreview: [h.span.children("NS")],
              nameField: {
                id: "ws-name",
                label: "Name",
                onInput: () => SimpleMessage.Noop(),
                value: "Northstar",
              },
              onCloseMediaMenu: SimpleMessage.Closed(),
              onCopyId: SimpleMessage.Noop(),
              onSave: SimpleMessage.Noop(),
              onSelectMediaFile: (name) => SimpleMessage.SelectedFile({ name }),
              onToggleMediaMenu: SimpleMessage.Noop(),
              secondaryField: {
                id: "ws-slug",
                label: "Slug",
                onInput: () => SimpleMessage.Noop(),
                prefix: "app.peal.social/",
                value: "northstar",
              },
              title: "Workspace",
            }),
        });

        const play = yield* HtmlPlay.make(IdentityHarness, {});
        const fileInput = Locator.and(Locator.tag("input"), Locator.attr("type", "file"));

        // Backdrop must NOT be a focusable <button>
        yield* play.expect(HtmlLocator.role("button", { name: "Close Logo picker" })).toBeAbsent();

        // Empty cancel must NOT dispatch empty filename
        yield* play.change(fileInput, { files: [], value: "" });
        yield* play.expectIgnored();
        assert.deepStrictEqual(play.root.model()?.files, []);

        // Real selected file reports clean filename
        yield* play.change(fileInput, {
          files: [new File(["png"], "brand-logo.png", { type: "image/png" })],
          value: "C:\\fakepath\\brand-logo.png",
        });
        assert.deepStrictEqual(play.root.model()?.files, ["brand-logo.png"]);
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "renders PealToastStack as top-layer popover, ignores empty PealField errors, preserves PealCodeBlock padding axes, and supports distinct PealModal/PealTabs keys",
    () =>
      Effect.gen(function* () {
        const SsrMessage = UiSchema.TaggedEnum({
          Noop: {},
        });

        const SsrHarness = Html.component({
          message: SsrMessage,
          model: Schema.Null,
          name: "SsrEdgeHarness",
        }).make({
          init: () => null,
          update: {
            Noop: () => null,
          },
          view: (h) =>
            h.div.children(
              PealInput(h, {
                error: "   ",
                hint: "Visible hint",
                id: "empty-err",
                label: "Optional field",
                onInput: () => SsrMessage.Noop(),
                value: "",
              }),
              PealCodeBlock(h, {
                className: "px-2 sm:p-0",
                code: "echo ok",
                lang: "bash",
              }),
              PealTabs(h, {
                active: "a1",
                ariaLabel: "View",
                items: [
                  { id: "a1", label: "Alpha" },
                  { id: "a2", label: "Beta" },
                ],
                key: "tabs-a",
                onSelect: () => SsrMessage.Noop(),
              }),
              PealTabs(h, {
                active: "b1",
                ariaLabel: "View",
                items: [
                  { id: "b1", label: "Gamma" },
                  { id: "b2", label: "Delta" },
                ],
                key: "tabs-b",
                onSelect: () => SsrMessage.Noop(),
              }),
              PealModal(h, {
                children: [h.p.children("First modal")],
                key: "modal-a",
                onClose: SsrMessage.Noop(),
                open: false,
                title: "Modal A",
              }),
              PealModal(h, {
                children: [h.p.children("Second modal")],
                key: "modal-b",
                onClose: SsrMessage.Noop(),
                open: true,
                title: "Modal B",
              }),
              PealToastStack(h, {
                onDismiss: () => SsrMessage.Noop(),
                toasts: [{ id: "t1", title: "Copied to clipboard", tone: "success" }],
              }),
            ),
        });

        const { html } = yield* HtmlServer.renderToHtml(SsrHarness, {});

        // Top-layer toast stack renders with popover="manual" + data-slot="toaster"
        assert.include(html, 'data-slot="toaster"');
        assert.include(html, 'popover="manual"');

        // Empty whitespace error does NOT set aria-invalid or hide hint
        const emptyErrInput = /<input[^>]*id="empty-err"[^>]*>/u.exec(html);
        assert.isNotNull(emptyErrInput);
        assert.notInclude(emptyErrInput[0], "aria-invalid");
        assert.include(emptyErrInput[0], 'aria-describedby="empty-err-hint"');
        assert.include(html, 'id="empty-err-hint"');

        // PealCodeBlock preserves vertical padding when only px-2 is passed (and ignores responsive sm:p-0)
        const preMatch = /<pre[^>]*data-language="bash"[^>]*>/u.exec(html);
        assert.isNotNull(preMatch);
        assert.include(preMatch[0], "py-4");
        assert.notInclude(preMatch[0], " p-4");
      }),
  );

  it.effect(
    "keeps PealToastStack interactive while PealModal is open and handles standalone Escape across popovers",
    () =>
      Effect.gen(function* () {
        const EdgeMessage = UiSchema.TaggedEnum({
          BackedFilter: {},
          ClosedActionMenu: {},
          ClosedFilterMenu: {},
          ClosedIdentityMenu: {},
          ClosedModalA: {},
          ClosedModalB: {},
          DismissedToast: { id: Schema.String },
          Noop: {},
          SelectedTabA: { id: Schema.String },
          SelectedTabB: { id: Schema.String },
        });

        const EdgeHarness = Html.component({
          message: EdgeMessage,
          model: Schema.Struct({
            actionMenuOpen: Schema.Boolean,
            activeCategory: Schema.NullOr(Schema.String),
            filterOpen: Schema.Boolean,
            identityMenuOpen: Schema.Boolean,
            modalAOpen: Schema.Boolean,
            modalBOpen: Schema.Boolean,
            tabA: Schema.String,
            tabB: Schema.String,
            toasts: Schema.Array(Schema.String),
          }),
          name: "EdgeHarness",
        }).make({
          init: () => ({
            actionMenuOpen: true,
            activeCategory: "status",
            filterOpen: true,
            identityMenuOpen: true,
            modalAOpen: false,
            modalBOpen: true,
            tabA: "a1",
            tabB: "b1",
            toasts: ["t1"],
          }),
          update: {
            BackedFilter: ($) => $.evolve({ activeCategory: null }),

            ClosedActionMenu: ($) => $.evolve({ actionMenuOpen: false }),

            ClosedFilterMenu: ($) => $.evolve({ activeCategory: null, filterOpen: false }),

            ClosedIdentityMenu: ($) => $.evolve({ identityMenuOpen: false }),

            ClosedModalA: ($) => $.evolve({ modalAOpen: false }),

            ClosedModalB: ($) => $.evolve({ modalBOpen: false }),

            DismissedToast: ($, { id }) =>
              $.evolve({ toasts: $.model.toasts.filter((item) => item !== id) }),

            Noop: ($) => $.model,

            SelectedTabA: ($, { id }) => $.evolve({ tabA: id }),

            SelectedTabB: ($, { id }) => $.evolve({ tabB: id }),
          },
          view: (h, model) =>
            h.div.children(
              PealActionMenu(h, {
                ariaLabel: "Item actions",
                items: [{ id: "del", label: "Delete", onSelect: EdgeMessage.Noop() }],
                onClose: EdgeMessage.ClosedActionMenu(),
                onToggle: EdgeMessage.Noop(),
                open: model.actionMenuOpen,
              }),
              PealFilterSortBar(h, {
                activeFilterCategory: model.activeCategory,
                filters: [
                  {
                    activeLabel: "Draft",
                    id: "status",
                    label: "Status",
                    onChange: () => EdgeMessage.Noop(),
                    onClear: EdgeMessage.Noop(),
                    options: [{ label: "Draft", value: "draft" }],
                    value: "draft",
                  },
                ],
                onBackFilterCategory: EdgeMessage.BackedFilter(),
                onCloseMenu: EdgeMessage.ClosedFilterMenu(),
                onOpenFilterCategory: () => EdgeMessage.Noop(),
                onToggleMenu: () => EdgeMessage.Noop(),
                openMenu: model.filterOpen ? "filter" : null,
              }),
              PealIdentitySettingsCard(h, {
                description: "Identity",
                dirty: false,
                footerHint: "Saved",
                idCopied: false,
                idCopyAriaLabel: "Copy ID",
                idFieldId: "edge-id",
                idLabel: "ID",
                idValue: "ws_1",
                mediaControls: [],
                mediaDescription: "Logo",
                mediaEditAriaLabel: "Edit logo",
                mediaLabel: "Logo",
                mediaMenuOpen: model.identityMenuOpen,
                mediaPreview: [h.span.children("NS")],
                nameField: {
                  id: "edge-name",
                  label: "Name",
                  onInput: () => EdgeMessage.Noop(),
                  value: "Northstar",
                },
                onCloseMediaMenu: EdgeMessage.ClosedIdentityMenu(),
                onCopyId: EdgeMessage.Noop(),
                onSave: EdgeMessage.Noop(),
                onToggleMediaMenu: EdgeMessage.Noop(),
                secondaryField: {
                  id: "edge-slug",
                  label: "Slug",
                  onInput: () => EdgeMessage.Noop(),
                  prefix: "app.peal.social/",
                  value: "northstar",
                },
                title: "Workspace",
              }),
              PealTabs(h, {
                active: model.tabA,
                ariaLabel: "View",
                items: [
                  { id: "a1", label: "Alpha" },
                  { id: "a2", label: "Beta" },
                ],
                key: "tabs-a",
                onSelect: (id) => EdgeMessage.SelectedTabA({ id }),
              }),
              PealTabs(h, {
                active: model.tabB,
                ariaLabel: "View",
                items: [
                  { id: "b1", label: "Gamma" },
                  { id: "b2", label: "Delta" },
                ],
                key: "tabs-b",
                onSelect: (id) => EdgeMessage.SelectedTabB({ id }),
              }),
              PealModal(h, {
                children: [h.p.children("First modal")],
                key: "modal-a",
                onClose: EdgeMessage.ClosedModalA(),
                open: model.modalAOpen,
                title: "Modal A",
              }),
              PealModal(h, {
                children: [h.p.children("Second modal")],
                key: "modal-b",
                onClose: EdgeMessage.ClosedModalB(),
                open: model.modalBOpen,
                title: "Modal B",
              }),
              PealToastStack(h, {
                onDismiss: (id) => EdgeMessage.DismissedToast({ id }),
                toasts: model.toasts.map((id) => ({
                  id,
                  title: "Copied to clipboard",
                  tone: "success",
                })),
              }),
            ),
        });

        const play = yield* HtmlPlay.make(EdgeHarness, {});

        // While modalB is open, PealToastStack remains exposed (not inert) and dismissible without closing modalB
        yield* play.click(HtmlLocator.role("button", { name: "Dismiss notification" }));
        assert.deepStrictEqual(play.root.model()?.toasts, []);
        assert.isTrue(play.root.model()?.modalBOpen);

        // Close modalB so underlying page popovers are interactive
        yield* play.click(HtmlLocator.role("button", { name: "Close modal" }));
        assert.isFalse(play.root.model()?.modalBOpen);

        yield* play.keydown(HtmlLocator.role("menu", { name: "Item actions" }), "Escape");
        assert.isFalse(play.root.model()?.actionMenuOpen);

        const filterBackBtn = HtmlLocator.role("button", { name: "Back to filter categories" });
        yield* play.keydown(filterBackBtn, "Escape");
        assert.isNull(play.root.model()?.activeCategory);
        assert.isTrue(play.root.model()?.filterOpen);

        yield* play.keydown(HtmlLocator.role("button", { name: /Filter/u }), "Escape");
        assert.isFalse(play.root.model()?.filterOpen);

        yield* play.keydown(HtmlLocator.role("button", { name: "Edit logo" }), "Escape");
        assert.isFalse(play.root.model()?.identityMenuOpen);
      }).pipe(Effect.provide(TestHost.layer())),
  );
});

describe("@peal/ui tokens class merging (tailwind-merge)", () => {
  it("resolves conflicting Tailwind utility classes while preserving orthogonal utilities", () => {
    assert.strictEqual(
      cn("bg-white px-4 py-2 text-zinc-900", false, null, undefined, "bg-zinc-950 px-2 text-white"),
      "py-2 bg-zinc-950 px-2 text-white",
    );
    assert.strictEqual(
      cx("rounded-lg border border-border p-4", "rounded-xl p-0"),
      "border border-border rounded-xl p-0",
    );
    assert.strictEqual(
      cn("border-[#415eee]/20 text-xs text-[#2840bd]", "dark:text-[#c3cffc]", "text-sm"),
      "border-[#415eee]/20 text-[#2840bd] dark:text-[#c3cffc] text-sm",
    );
  });
});

describe("@peal/ui dashboard layout and widget primitives", () => {
  const LayoutMsg = UiSchema.TaggedEnum({
    ClickedWidgetLink: {},
    SelectedListItem: { id: Schema.String },
  });

  const LayoutModel = Schema.Struct({
    linkClicks: Schema.Finite,
    selectedId: Schema.NullOr(Schema.String),
  });

  const LayoutHarness = Html.component({
    message: LayoutMsg,
    model: LayoutModel,
    name: "LayoutPrimitivesHarness",
  }).make({
    init: () => ({
      linkClicks: 0,
      selectedId: null,
    }),
    update: {
      ClickedWidgetLink: ($) => $.evolve({ linkClicks: $.model.linkClicks + 1 }),

      SelectedListItem: ($, { id }) => $.evolve({ selectedId: id }),
    },
    view: (h, model) =>
      h.div.children(
        PealWidgetRow(h, {
          children: [
            PealWidgetContainer(h, {
              action: [
                PealWidgetLink(h, {
                  ariaLabel: "View analytics",
                  onPress: LayoutMsg.ClickedWidgetLink(),
                }),
              ],
              children: [
                PealMonthlyBars(h, {
                  bars: [
                    { formatted: "1,200", key: "oct", label: "Oct", value: 1200 },
                    { formatted: "2,400", key: "nov", label: "Nov", value: 2400 },
                    {
                      formatted: "3,600",
                      highlighted: true,
                      key: "dec",
                      label: "Dec",
                      value: 3600,
                    },
                  ],
                }),
              ],
              headline: [h.span.children("7,200")],
              title: "Organic Reach",
            }),
            PealWidgetContainer(h, {
              children: [
                PealListRow(h, {
                  children: [h.span.children("Scheduled posts")],
                  onPress: LayoutMsg.SelectedListItem({ id: "scheduled" }),
                  trailing: [h.span.children("6")],
                }),
              ],
              title: "Queue Summary",
            }),
          ],
        }),
        PealSettingsGroup(h, {
          children: [
            PealSettingsGroupItem(h, {
              children: [h.span.children("Configured")],
              description: "Daily cadence",
              layout: "inline",
              title: "Queue Slots",
            }),
          ],
          description: "Automated slots",
          title: "Publishing Cadence",
        }),
        PealShadowBox(h, {
          children: [
            PealList(h, {
              children: [
                PealListItem(h, {
                  children: [h.span.children("Item Alpha")],
                  key: "alpha",
                  selected: model.selectedId === "scheduled",
                }),
              ],
            }),
          ],
        }),
      ),
  });

  it.effect("dispatches widget links, list row actions, and renders bars & settings groups", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LayoutHarness, {});

      yield* play.expect(Locator.text("Organic Reach")).toExist();
      yield* play.expect(Locator.text("3,600")).toExist();
      yield* play.expect(Locator.text("Publishing Cadence")).toExist();
      yield* play.expect(Locator.text("Scheduled posts")).toExist();

      yield* play.click(HtmlLocator.role("button", { name: "View analytics" }));
      assert.equal(play.root.model()?.linkClicks, 1);

      yield* play.click(HtmlLocator.role("button", { name: "Scheduled posts" }));
      assert.equal(play.root.model()?.selectedId, "scheduled");
    }).pipe(Effect.provide(TestHost.layer())),
  );
});

describe("@peal/ui currency, compact count, top-layer PealActionMenu, and responsive AppShell SVG IDs", () => {
  it("formats 0-, 2-, and 3-decimal ISO-4217 currencies, groups mixed totals without summing, preserves fractional inputs, and promotes 999960 to 1M", () => {
    assert.strictEqual(formatMinorCurrency(5000, "JPY"), "¥5,000");
    assert.strictEqual(formatMinorCurrency(10_000, "KRW"), "₩10,000");
    assert.strictEqual(formatMinorCurrency(4950, "USD"), "$49.50");
    assert.strictEqual(formatMinorCurrency(5000, "USD"), "$50");
    assert.strictEqual(formatMinorCurrency(45_000, "EUR"), "€450");
    assert.strictEqual(formatMinorCurrency(1250, "KWD"), "KWD 1.250");
    assert.strictEqual(formatMinorCurrency(5000, "KWD"), "KWD 5");
    assert.strictEqual(formatMinorCurrency(4950, "CAD"), "CAD 49.50");

    assert.strictEqual(
      formatCurrencyMinorTotals([
        { amount: 112_000, currency: "USD" },
        { amount: 45_000, currency: "EUR" },
        { amount: 5000, currency: "JPY" },
        { amount: 8000, currency: "USD" },
      ]),
      "$1,200 · €450 · ¥5,000",
    );

    assert.strictEqual(minorUnitsToInputString(4950, "USD"), "49.5");
    assert.strictEqual(minorUnitsToInputString(4995, "USD"), "49.95");
    assert.strictEqual(minorUnitsToInputString(5000, "USD"), "50");
    assert.strictEqual(minorUnitsToInputString(5000, "JPY"), "5000");
    assert.strictEqual(minorUnitsToInputString(1250, "KWD"), "1.25");

    assert.strictEqual(formatCompactCount(999_949), "999.9k");
    assert.strictEqual(formatCompactCount(999_950), "1M");
    assert.strictEqual(formatCompactCount(999_960), "1M");
    assert.strictEqual(formatCompactCount(-999_960), "-1M");
    assert.strictEqual(formatCompactCount(12_480), "12.5k");
  });

  it.live(
    "renders PealActionMenu as a top-layer popover outside container overflow with keyboard arrow navigation and Enter selection",
    () =>
      Effect.gen(function* () {
        const MenuMsg = UiSchema.TaggedEnum({
          Closed: {},
          Picked: { id: Schema.String },
          Toggled: {},
        });
        const MenuModel = Schema.Struct({
          open: Schema.Boolean,
          picked: Schema.Array(Schema.String),
        });

        const MenuHarness = Html.component({
          message: MenuMsg,
          model: MenuModel,
          name: "ActionMenuKeyboardHarness",
        }).make({
          init: () => ({ open: false, picked: [] }),
          update: {
            Closed: ($) => $.evolve({ open: false }),

            Picked: ($, { id }) => $.evolve({ open: false, picked: [...$.model.picked, id] }),

            Toggled: ($) => $.evolve({ open: !$.model.open }),
          },
          view: (h, model) =>
            PealSettingsListCard(h, {
              children: [
                h.div.key("row-1").children(
                  PealActionMenu(h, {
                    ariaLabel: "Row 1 actions",
                    items: [
                      { id: "edit", label: "Edit post", onSelect: MenuMsg.Picked({ id: "edit" }) },
                      {
                        id: "duplicate",
                        label: "Duplicate",
                        onSelect: MenuMsg.Picked({ id: "duplicate" }),
                      },
                      {
                        danger: true,
                        id: "delete",
                        label: "Delete",
                        onSelect: MenuMsg.Picked({ id: "delete" }),
                      },
                    ],
                    key: "menu-row-1",
                    onClose: MenuMsg.Closed(),
                    onToggle: MenuMsg.Toggled(),
                    open: model.open,
                  }),
                ),
              ],
            }),
        });

        const { html } = yield* HtmlServer.renderToHtml(MenuHarness, {});
        // Top-layer manual popover escapes overflow-hidden card clipping
        assert.include(html, 'popover="manual"');
        assert.include(html, 'data-slot="menu-positioner"');

        const play = yield* HtmlPlay.make(MenuHarness, {});
        const trigger = HtmlLocator.role("button", { name: "Row 1 actions" });
        const menu = HtmlLocator.role("menu", { name: "Row 1 actions" });

        // ArrowDown on trigger opens the menu on the first item
        yield* play.keydown(trigger, "ArrowDown");
        assert.isTrue(play.root.model()?.open);
        yield* play
          .expect(HtmlLocator.role("menuitem", { name: "Edit post" }))
          .toHaveAttribute("data-highlighted", "");

        // ArrowDown moves highlight to Duplicate, Enter on the focused menuitem picks it
        yield* play.keydown(menu, "ArrowDown");
        const duplicateItem = HtmlLocator.role("menuitem", { name: "Duplicate" });
        yield* play.expect(duplicateItem).toHaveAttribute("data-highlighted", "");
        yield* play.keydown(duplicateItem, "Enter");
        assert.deepStrictEqual(play.root.model()?.picked, ["duplicate"]);
        assert.isFalse(play.root.model()?.open);
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "assigns distinct SVG clip-path IDs across AppShell desktop sidebar, mobile drawer, and mobile top bar",
    () =>
      Effect.gen(function* () {
        const LogoMsg = UiSchema.TaggedEnum({ Noop: {} });
        const LogoHarness = Html.component({
          message: LogoMsg,
          model: Schema.Null,
          name: "AppShellLogoHarness",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            AppShell(h, {
              activeNav: "publish",
              activeWorkspace: {
                id: "ws_1",
                logoColor: "bg-zinc-900",
                logoInitials: "NS",
                name: "Northstar",
                planLabel: "Agency",
                slug: "northstar",
              },
              backToWorkspaceHref: "/northstar/publish",
              children: [h.p.children("Body")],
              mobileMenuOpen: true,
              navItems: [{ href: "/northstar/publish", id: "publish", label: "Publish" }],
              onBackToWorkspace: LogoMsg.Noop(),
              onClosePopovers: LogoMsg.Noop(),
              onCreateWorkspace: LogoMsg.Noop(),
              onNavigate: () => LogoMsg.Noop(),
              onNavigateSettings: () => LogoMsg.Noop(),
              onSelectWorkspace: () => LogoMsg.Noop(),
              onSignOut: LogoMsg.Noop(),
              onToggleMobileMenu: LogoMsg.Noop(),
              onToggleUserMenu: LogoMsg.Noop(),
              onToggleWorkspaceMenu: LogoMsg.Noop(),
              pageTitle: "Publish",
              settingsNavItems: [],
              sidebarMode: "workspace",
              user: {
                avatarInitials: "MC",
                email: "maya@northstar.example",
                name: "Maya Chen",
              },
              userMenuOpen: false,
              workspaceMenuOpen: false,
              workspaces: [],
            }),
        });

        const { html } = yield* HtmlServer.renderToHtml(LogoHarness, {});
        const clipIds = [...html.matchAll(/<clipPath[^>]*id="([^"]+)"/gu)].map((m) => m[1] ?? "");

        assert.isAtLeast(clipIds.length, 9);
        assert.strictEqual(new Set(clipIds).size, clipIds.length);
        assert.isTrue(clipIds.some((id) => id.startsWith("shell-desktop-mark-")));
        assert.isTrue(clipIds.some((id) => id.startsWith("shell-drawer-mark-")));
        assert.isTrue(clipIds.some((id) => id.startsWith("shell-mobile-mark-")));
      }),
  );
});

describe("@peal/ui PealSelect, PealSegmented, chart axis, and platform marks", () => {
  const ChoiceMessage = UiSchema.TaggedEnum({
    ChangedRole: { value: Schema.String },
    PickedRange: { value: Schema.String },
  });

  const ChoiceHarness = Html.component({
    message: ChoiceMessage,
    model: Schema.Struct({ range: Schema.String, role: Schema.String }),
    name: "ChoiceHarness",
  }).make({
    init: () => ({ range: "7d", role: "editor" }),
    update: {
      ChangedRole: ($, { value }) => $.evolve({ role: value }),

      PickedRange: ($, { value }) => $.evolve({ range: value }),
    },
    view: (h, model) =>
      h.div.children(
        PealSelect(h, {
          hideLabel: true,
          id: "member-role",
          label: "Role for Elena",
          onChange: (value) => ChoiceMessage.ChangedRole({ value }),
          options: [
            { label: "Editor", value: "editor" },
            { label: "Owner", value: "owner" },
          ],
          value: model.role,
        }),
        PealSegmented(h, {
          ariaLabel: "Preview connection",
          items: [
            { children: ["7d"], id: "7d" },
            {
              ariaLabel: "Preview LinkedIn",
              children: [PealPlatformIcon(h, "linkedin")],
              id: "linkedin",
            },
          ],
          onSelect: (value) => ChoiceMessage.PickedRange({ value }),
          value: model.range,
        }),
      ),
  });

  it.effect("names every control and reports the picked value and pressed state", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ChoiceHarness, {});
      const role = HtmlLocator.role("combobox", { name: "Role for Elena" });
      const week = HtmlLocator.role("button", { name: "7d" });
      const linkedin = HtmlLocator.role("button", { name: "Preview LinkedIn" });

      scene.expect(role).toExist();
      scene.expect(week).toHaveAttribute("aria-pressed", "true");
      scene.expect(linkedin).toHaveAttribute("aria-pressed", "false");

      scene.click(linkedin);
      scene.expect(linkedin).toHaveAttribute("aria-pressed", "true");
      scene.expect(week).toHaveAttribute("aria-pressed", "false");
    }),
  );

  it.effect("labels the chart with round gridlines that contain the highest point", () =>
    Effect.gen(function* () {
      const AxisHarness = Html.component({
        message: ChoiceMessage,
        model: Schema.Null,
        name: "AxisHarness",
      }).make({
        init: ($) => $.set(null),
        update: {
          ChangedRole: ($) => $.model,

          PickedRange: ($) => $.model,
        },
        view: (h) =>
          PealAreaChart(h, {
            idPrefix: "axis",
            points: [
              { label: "Dec 01", primary: 1200 },
              { label: "Dec 02", primary: 6750 },
            ],
            primaryLabel: "Peal",
            title: "Impressions",
          }),
      });

      const { html } = yield* HtmlServer.renderToHtml(AxisHarness, {});
      for (const label of [">0<", ">2k<", ">4k<", ">6k<", ">8k<", ">Dec 01<", ">Dec 02<"]) {
        assert.include(html, label);
      }
    }),
  );
});

describe("@peal/ui wave 1 accessibility and responsive regressions", () => {
  const WaveMsg = UiSchema.TaggedEnum({
    ChangedQuery: { query: Schema.String },
    Closed: {},
    Hovered: { index: Schema.NullOr(Schema.Finite) },
    Noop: {},
    ToggledMobile: {},
  });

  it.effect(
    "gives PealSwitch an accessible name, renders PealWidgetContainer as h2, and wires PealButton/PealSelect/PealToast/PealCopyButton/PealCodeBlock",
    () =>
      Effect.gen(function* () {
        const SsrHarness = Html.component({
          message: WaveMsg,
          model: Schema.Null,
          name: "Wave1SsrHarness",
        }).make({
          init: () => null,
          update: {
            ChangedQuery: () => null,

            Closed: () => null,

            Hovered: () => null,

            Noop: () => null,

            ToggledMobile: () => null,
          },
          view: (h) =>
            h.div.children(
              PealSwitch(h, {
                checked: false,
                label: "Email digests",
                onToggle: () => WaveMsg.Noop(),
              }),
              PealButton(h, {
                ariaBusy: true,
                ariaDescribedBy: "save-help",
                children: ["Save"],
                shortcut: "⌘S",
                title: "Save draft",
              }),
              PealSelect(h, {
                describedBy: "extra-help",
                error: "Choose a timezone",
                id: "tz",
                label: "Timezone",
                onChange: () => WaveMsg.Noop(),
                options: [{ label: "UTC", value: "UTC" }],
                value: "UTC",
              }),
              PealWidgetContainer(h, {
                action: [
                  PealWidgetLink(h, {
                    ariaLabel: "Open report",
                    onPress: WaveMsg.Noop(),
                  }),
                ],
                children: [h.p.children("Widget body")],
                title: "Channel mix",
              }),
              PealToastStack(h, {
                onDismiss: () => WaveMsg.Noop(),
                toasts: [
                  { id: "t-ok", title: "Saved", tone: "success" },
                  { id: "t-err", title: "Failed", tone: "danger" },
                ],
              }),
              PealCopyButton(h, {
                ariaLabel: "Copy token",
                copied: true,
                label: "Copy",
                onCopy: WaveMsg.Noop(),
              }),
              PealCodeBlock(h, {
                code: "const ok = true;",
                lang: "text",
              }),
              PealCard(h, {
                children: [h.p.children("Card body")],
                title: "Long workspace configuration title",
              }),
              PealCallout(h, {
                body: "Beta rollout active.",
                title: "Note",
                tone: "lavender",
              }),
              PealBadge(h, {
                label: "Draft",
                tone: "yellow",
              }),
            ),
        });

        const { html } = yield* HtmlServer.renderToHtml(SsrHarness, {});

        // PealSwitch accessible name
        const switchBtn = /<button[^>]*data-slot="switch"[^>]*>/u.exec(html);
        assert.isNotNull(switchBtn);
        assert.include(switchBtn[0], 'aria-label="Email digests"');

        // PealButton wires aria-busy, aria-describedby, title, and hides shortcut on mobile
        const saveBtn = /<button[^>]*title="Save draft"[^>]*>/u.exec(html);
        assert.isNotNull(saveBtn);
        assert.include(saveBtn[0], 'aria-busy="true"');
        assert.include(saveBtn[0], 'aria-describedby="save-help"');
        const saveKbd = /<kbd[^>]*>⌘S<\/kbd>/u.exec(html);
        assert.isNotNull(saveKbd);
        assert.include(saveKbd[0], "max-sm:hidden");

        // PealSelect combines error id and describedBy
        const selectEl = /<select[^>]*id="tz"[^>]*>/u.exec(html);
        assert.isNotNull(selectEl);
        assert.include(selectEl[0], 'aria-invalid="true"');
        assert.include(selectEl[0], 'aria-describedby="tz-error extra-help"');
        assert.include(html, 'id="tz-error"');

        // PealWidgetContainer renders h2 (not h3) and PealWidgetLink exposes data-slot="icon-button"
        assert.include(html, "Channel mix");
        assert.notInclude(html, "<h3");
        const widgetLink = /<button[^>]*aria-label="Open report"[^>]*>/u.exec(html);
        assert.isNotNull(widgetLink);
        assert.include(widgetLink[0], 'data-slot="icon-button"');

        // PealToastStack uses top-3 mobile positioning and separates status/alert regions (no nesting)
        assert.include(html, "top-3");
        assert.include(html, "sm:bottom-5");
        assert.include(html, 'data-slot="toaster"');
        const toasterTag = /<div[^>]*data-slot="toaster"[^>]*>/u.exec(html);
        assert.isNotNull(toasterTag);
        assert.notInclude(toasterTag[0], 'role="status"');
        assert.include(html, 'role="alert"');

        // PealCopyButton announces copied status in a sibling live region
        assert.include(html, "Copied to clipboard");

        // PealCodeBlock is keyboard focusable for horizontal scrolling
        const preEl = /<pre[^>]*>/u.exec(html);
        assert.isNotNull(preEl);
        assert.include(preEl[0], 'tabindex="0"');

        // Lavender callout uses theme token and yellow badge uses theme token
        assert.include(html, "bg-peal-lavender-50");
        assert.include(html, "bg-peal-yellow-100");
      }),
  );

  it.effect("PealModal blocks dismissal while submitting or when dismiss options are false", () =>
    Effect.gen(function* () {
      const SubmittingModalHarness = Html.component({
        message: WaveMsg,
        model: Schema.Struct({ closeCount: Schema.Finite, open: Schema.Boolean }),
        name: "SubmittingModalHarness",
      }).make({
        init: () => ({ closeCount: 0, open: true }),
        update: {
          ChangedQuery: ($) => $.model,

          Closed: ($) => $.evolve({ closeCount: $.model.closeCount + 1, open: false }),

          Hovered: ($) => $.model,

          Noop: ($) => $.model,

          ToggledMobile: ($) => $.model,
        },
        view: (h, model) =>
          PealModal(h, {
            children: [h.p.children("Saving changes")],
            dismissOnEscape: false,
            dismissOnOutsidePress: false,
            onClose: WaveMsg.Closed(),
            open: model.open,
            submitting: true,
            title: "Save workspace",
          }),
      });

      const play = yield* HtmlPlay.make(SubmittingModalHarness, {});
      const closeBtn = HtmlLocator.role("button", { name: "Close modal" });

      yield* play.expect(closeBtn).toHaveAttribute("aria-busy", "true");
      yield* play.expect(closeBtn).toHaveAttribute("disabled", "");
      assert.equal(play.root.model()?.closeCount, 0);
      assert.isTrue(play.root.model()?.open);
    }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "AppShell renders drawer Close navigation button, mobile alert bell, and closes drawer on Escape from trigger",
    () =>
      Effect.gen(function* () {
        const MobileShellHarness = Html.component({
          message: WaveMsg,
          model: Schema.Struct({ mobileOpen: Schema.Boolean }),
          name: "MobileShellHarness",
        }).make({
          init: () => ({ mobileOpen: true }),
          update: {
            ChangedQuery: ($) => $.model,

            Closed: ($) => $.model,

            Hovered: ($) => $.model,

            Noop: ($) => $.model,

            ToggledMobile: ($) => $.evolve({ mobileOpen: !$.model.mobileOpen }),
          },
          view: (h, model) =>
            AppShell(h, {
              activeNav: "publish",
              activeWorkspace: {
                id: "ws_1",
                logoColor: "bg-zinc-900",
                logoInitials: "NS",
                name: "Northstar Very Long Workspace Name",
                planLabel: "Agency",
                slug: "northstar",
              },
              backToWorkspaceHref: "/northstar/publish",
              children: [h.p.children("Body")],
              expiringConnectionsCount: 2,
              mobileMenuOpen: model.mobileOpen,
              navItems: [{ href: "/northstar/publish", id: "publish", label: "Publish" }],
              onBackToWorkspace: WaveMsg.Noop(),
              onClosePopovers: WaveMsg.Noop(),
              onCreateWorkspace: WaveMsg.Noop(),
              onNavigate: () => WaveMsg.Noop(),
              onNavigateSettings: () => WaveMsg.Noop(),
              onOpenConnectionsHealth: WaveMsg.Noop(),
              onSelectWorkspace: () => WaveMsg.Noop(),
              onSignOut: WaveMsg.Noop(),
              onToggleMobileMenu: WaveMsg.ToggledMobile(),
              onToggleUserMenu: WaveMsg.Noop(),
              onToggleWorkspaceMenu: WaveMsg.Noop(),
              pageTitle: "Publish",
              settingsNavItems: [],
              sidebarMode: "workspace",
              user: {
                avatarInitials: "MC",
                email: "maya@northstar.example",
                name: "Maya Chen",
              },
              userMenuOpen: false,
              workspaceMenuOpen: false,
              workspaces: [],
            }),
        });

        const play = yield* HtmlPlay.make(MobileShellHarness, {});

        yield* play.expect(HtmlLocator.role("button", { name: "Close navigation" })).toExist();
        yield* play
          .expect(HtmlLocator.role("button", { name: "Close navigation drawer" }))
          .toBeAbsent();
        yield* play
          .expect(HtmlLocator.role("button", { name: "2 connection alerts" }))
          .toHaveCount(3);

        yield* play.keydown(HtmlLocator.role("button", { name: "Open navigation menu" }), "Escape");
        assert.isFalse(play.root.model()?.mobileOpen);
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "PealCommandPalette lets Home/End move input caret when query is non-empty and exposes status text",
    () =>
      Effect.gen(function* () {
        const QueryPaletteHarness = Html.component({
          message: WaveMsg,
          model: Schema.Struct({ query: Schema.String }),
          name: "QueryPaletteHarness",
        }).make({
          init: () => ({ query: "po" }),
          update: {
            ChangedQuery: ($, { query }) => $.evolve({ query }),

            Closed: ($) => $.model,

            Hovered: ($) => $.model,

            Noop: ($) => $.model,

            ToggledMobile: ($) => $.model,
          },
          view: (h, model) =>
            PealCommandPalette(h, {
              items: [
                { group: "Nav", id: "posts-a", label: "Posts A", onSelect: WaveMsg.Noop() },
                { group: "Nav", id: "posts-b", label: "Posts B", onSelect: WaveMsg.Noop() },
              ],
              onChangeQuery: (query) => WaveMsg.ChangedQuery({ query }),
              onClose: WaveMsg.Closed(),
              open: true,
              query: model.query,
            }),
        });

        const play = yield* HtmlPlay.make(QueryPaletteHarness, {});
        const searchBox = HtmlLocator.role("combobox", { name: "Search commands and posts" });

        yield* play.expect(HtmlLocator.role("status")).toHaveText("2 commands available.");
        yield* play.keydown(searchBox, "End");
        yield* play.expectIgnored();
        yield* play
          .expect(HtmlLocator.role("option", { name: "Posts A" }))
          .toHaveAttribute("aria-selected", "true");
        yield* play
          .expect(HtmlLocator.role("option", { name: "Posts B" }))
          .toHaveAttribute("aria-selected", "false");
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "PealAreaChart ignores touch pointerenter, clears hover on blur, and renders single-point dot",
    () =>
      Effect.gen(function* () {
        const ChartHarness = Html.component({
          message: WaveMsg,
          model: Schema.Struct({ hovered: Schema.NullOr(Schema.Finite) }),
          name: "ChartWave1Harness",
        }).make({
          init: () => ({ hovered: null }),
          update: {
            ChangedQuery: ($) => $.model,

            Closed: ($) => $.model,

            Hovered: ($, { index }) => $.evolve({ hovered: index }),

            Noop: ($) => $.model,

            ToggledMobile: ($) => $.model,
          },
          view: (h, model) =>
            PealAreaChart(h, {
              hoveredIndex: model.hovered,
              idPrefix: "single",
              onHoverPoint: (index) => WaveMsg.Hovered({ index }),
              points: [{ label: "Dec 14", primary: 420 }],
              primaryLabel: "Impressions",
              title: "Reach",
            }),
        });

        const scene = yield* HtmlScene.make(ChartHarness, {});
        const hitBtn = HtmlLocator.role("button", { name: "Dec 14: Impressions 420" });

        scene.fire(hitBtn, "pointerenter", makePointer({ pointerType: "touch" })).expectIgnored();
        scene.fire(hitBtn, "pointerenter", makePointer({ pointerType: "mouse" }));
        scene.expect(Locator.text("Dec 14")).toExist();

        scene.fire(hitBtn, "blur", {});
        scene.expect(hitBtn).toExist();
      }),
  );
});
