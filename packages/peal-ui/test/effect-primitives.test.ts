import { DateTime, Effect, Schema } from "effect";
import type { Scope } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { describe, expect, it } from "vitest";
import { uiBarChart, uiLineChart } from "../src/effect/chart.ts";
import { uiEmojiPicker } from "../src/effect/emoji-picker.ts";
import { ConnectMenuIsland } from "../src/effect/island-connect-menu.ts";
import {
  uiAccordion,
  uiAlertDialog,
  uiCalendar,
  uiCommand,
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
  uiAlert,
  uiBadge,
  uiButton,
  uiCheckbox,
  uiEmptyState,
  uiInput,
  uiListToolbar,
  uiProgress,
  uiRadioGroup,
  uiSelectionBar,
  uiSlider,
  uiSwitch,
  uiTable,
  uiTableBody,
  uiTableCell,
  uiTableHead,
  uiTableHeader,
  uiTableRow,
  uiThemeToggle,
} from "../src/effect/primitives.ts";
import {
  uiAccountPricer,
  uiBrandField,
  uiChangelogRow,
  uiCtaBand,
  uiFaqSection,
  uiFeatureGrid,
  uiProductShowcase,
  uiSectionOpener,
  uiSiteFooter,
  uiSiteHeader,
} from "../src/effect/site-blocks.ts";

const runPlay = async <A, E>(
  effect: Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>,
): Promise<A> =>
  await effect.pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);

const NoopMsg = UiSchema.TaggedEnum({
  Noop: {},
});

const noop = () => NoopMsg.Noop();

describe("peal-ui Effect UI primitives & overlays (keyboard, ARIA, dismissal)", () => {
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

  it("opens uiDialog on trigger press and dismisses via Close button", async () => {
    await runPlay(
      Effect.gen(function* testDialog() {
        const play = yield* HtmlPlay.make(DialogDemo, {});
        const openBtn = HtmlLocator.role("button", { name: "Open dialog" });

        const dialog = HtmlLocator.role("dialog", {
          name: "Workspace settings",
        });

        const closeBtn = HtmlLocator.role("button", { name: "Close" });

        yield* play.click(openBtn);
        yield* play.expect(dialog).toExist();
        yield* play.click(closeBtn);
        yield* play.expect(dialog).toBeAbsent();
      }),
    );
  });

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

  it("renders uiAlertDialog with alertdialog role and confirms action", async () => {
    await runPlay(
      Effect.gen(function* testAlertDialog() {
        const play = yield* HtmlPlay.make(AlertDemo, {});

        yield* play.click(HtmlLocator.role("button", { name: "Delete item" }));
        yield* play
          .expect(HtmlLocator.role("alertdialog", { name: "Delete workspace?" }))
          .toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));
        yield* play.expect(Locator.text("Deleted")).toExist();
      }),
    );
  });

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

  it("switches uiTabs with keyboard ArrowRight roving focus and ARIA selection", async () => {
    await runPlay(
      Effect.gen(function* testTabs() {
        const play = yield* HtmlPlay.make(TabsDemo, {});
        const general = HtmlLocator.role("tab", { name: "General" });
        const members = HtmlLocator.role("tab", { name: /Members/u });

        yield* play.expect(Locator.text("Panel: general")).toExist();
        yield* play.keydown(general, "ArrowRight");
        yield* play.expect(members).toHaveAttribute("tabindex", "0");
        yield* play.click(members);
        yield* play.expect(members).toHaveAttribute("aria-selected", "true");
        yield* play.expect(Locator.text("Panel: members")).toExist();
      }),
    );
  });

  const ControlsMsg = UiSchema.TaggedEnum({
    Checked: { checked: Schema.Boolean },
    Radio: { value: Schema.String },
    Slide: { value: Schema.Number },
    Switch: { checked: Schema.Boolean },
    Theme: { preference: Schema.Literals(["system", "light", "dark"]) },
    ToggleAcc: { open: Schema.Array(Schema.String) },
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
      slider: Schema.Number,
      theme: Schema.Literals(["system", "light", "dark"]),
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
      theme: "system",
    }),
    update: {
      Checked: ($, { checked }) => $.evolve({ checked }),
      Radio: ($, { value }) => $.evolve({ mode: value }),
      Slide: ($, { value }) => $.evolve({ slider: value }),
      Switch: ($, { checked }) => $.evolve({ enabled: checked }),
      Theme: ($, { preference }) => $.evolve({ theme: preference }),
      ToggleAcc: ($, { open }) => $.evolve({ acc: [...open] }),
      TypedName: ($, { value }) => $.evolve({ name: value }),
    },
    view: (h, model) =>
      h.div.children(
        uiInput(h, {
          ariaLabel: "Workspace name",
          onUpdate: (value) => ControlsMsg.TypedName({ value }),
          value: model.name,
        }),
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
        uiSlider(h, {
          ariaLabel: "Accounts",
          key: "accounts-slider",
          max: 50,
          min: 1,
          onMove: (value) => ControlsMsg.Slide({ value }),
          value: model.slider,
        }),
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
      ),
  });

  it("drives Input, Switch, Checkbox, RadioGroup, ThemeToggle, and Accordion via ARIA roles", async () => {
    await runPlay(
      Effect.gen(function* testControls() {
        const play = yield* HtmlPlay.make(ControlsDemo, {});

        yield* play.type(HtmlLocator.role("textbox", { name: "Workspace name" }), "Maple");
        yield* play
          .expect(HtmlLocator.role("textbox", { name: "Workspace name" }))
          .toHaveValue("Maple");
        yield* play.click(HtmlLocator.role("switch", { name: "Enable alerts" }));
        yield* play
          .expect(HtmlLocator.role("switch", { name: "Enable alerts" }))
          .toHaveAttribute("aria-checked", "true");
        yield* play.click(HtmlLocator.role("checkbox", { name: "Accept terms" }));
        yield* play
          .expect(HtmlLocator.role("checkbox", { name: "Accept terms" }))
          .toHaveAttribute("aria-checked", "true");
        yield* play.click(HtmlLocator.role("button", { name: "Dark" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Dark" }))
          .toHaveAttribute("aria-pressed", "true");
        yield* play.click(HtmlLocator.role("button", { name: "Question one" }));
        yield* play.expect(Locator.text("Answer one")).toExist();
      }),
    );
  });

  it("SSR renders overlays, charts, emoji picker, table, and site blocks with semantic slots and zero dark: sprawl", async () => {
    await Effect.runPromise(
      Effect.gen(function* testSsr() {
        const Showcase = Html.component({
          message: NoopMsg,
          model: Schema.Struct({}),
          name: "Showcase",
        }).make({
          init: () => ({}),
          update: {
            Noop: ($) => $.model,
          },
          view: (h) =>
            withTooltips(
              h,
              h.div.children(
                uiSiteHeader(h, {
                  brandHref: "/",
                  mobileOpen: false,
                  nav: [{ current: true, href: "/pricing/", label: "Pricing" }],
                  onThemeChange: noop,
                  onToggleMobile: noop,
                  themePreference: "system",
                }),
                uiSectionOpener(h, {
                  eyebrow: "Products",
                  index: "01 / 06",
                  title: "One foundation",
                }),
                uiProductShowcase(
                  h,
                  { title: "Preview", url: "app.peal.social/posts" },
                  uiBadge(h, "Scheduled", "brand"),
                  uiAlert(h, {
                    description: "12 posts scheduled",
                    title: "Queue healthy",
                    variant: "success",
                  }),
                  uiProgress(h, 64, 100, "", "Quota"),
                  uiBarChart(
                    h,
                    [
                      { label: "Mon", value: 12 },
                      { label: "Tue", value: 18 },
                    ],
                    { ariaLabel: "Organic reach" },
                  ),
                  uiLineChart(
                    h,
                    [
                      { label: "Mon", value: 4 },
                      { label: "Tue", value: 9 },
                    ],
                    { ariaLabel: "Impressions" },
                  ),
                  uiTable(
                    h,
                    {},
                    uiTableHeader(
                      h,
                      uiTableRow(
                        h,
                        undefined,
                        uiTableHead(h, undefined, "Account"),
                        uiTableHead(h, undefined, "Posts"),
                      ),
                    ),
                    uiTableBody(
                      h,
                      uiTableRow(
                        h,
                        undefined,
                        uiTableCell(h, undefined, "@maple"),
                        uiTableCell(h, undefined, "42"),
                      ),
                    ),
                  ),
                  uiListToolbar(h, { leading: h.span.children("Filters") }),
                  uiSelectionBar(h, {
                    actions: h.span.children("Delete"),
                    count: 2,
                    countLabel: "2 selected",
                  }),
                  uiEmptyState(h, { title: "No drafts yet" }),
                ),
                uiFeatureGrid(h, {
                  features: [
                    {
                      description: "Schedule across channels.",
                      icon: "calendar",
                      id: "f1",
                      title: "Publishing",
                    },
                  ],
                }),
                uiAccountPricer(h, {
                  accounts: 5,
                  bands: [],
                  key: "pricer",
                  labels: {
                    accountsLabel: "Social accounts",
                    averageLabel: "{price} / account",
                    totalLabel: "Monthly total",
                  },
                  monthlyTotalFormatted: "$25",
                  onAccountsChange: noop,
                  perAccountFormatted: "$5",
                }),
                uiFaqSection(h, {
                  groups: [
                    {
                      id: "g1",
                      questions: [
                        {
                          answer: "Yes.",
                          id: "q1",
                          question: "Self-hostable?",
                        },
                      ],
                    },
                  ],
                  key: "site-faq",
                  onToggle: noop,
                  openItems: ["q1"],
                }),
                uiChangelogRow(h, {
                  date: "2026-12-05",
                  title: "Dual-theme design system",
                  version: "v2.0",
                }),
                uiCtaBand(h, {
                  primaryAction: { href: "/start", label: "Start for free" },
                  title: "Ship faster together",
                }),
                uiBrandField(h, {}, h.p.children("Anchor")),
                uiEmojiPicker(h, {
                  entries: [{ emoji: "🚀", label: "rocket" }],
                  key: "emoji",
                  onPick: noop,
                  onQueryChange: noop,
                  query: "",
                }),
                uiCalendar(h, {
                  key: "cal",
                  month: DateTime.makeUnsafe("2026-12-01T00:00:00Z"),
                  onMonthChange: noop,
                  onPick: noop,
                  today: DateTime.makeUnsafe("2026-12-05T00:00:00Z"),
                  value: null,
                }),
                uiDrawer(h, {
                  content: h.p.children("Drawer"),
                  key: "drawer",
                  onClose: noop,
                  open: false,
                  title: "Details",
                }),
                uiPopover(h, {
                  content: h.p.children("Info"),
                  key: "pop",
                  onClose: noop,
                  onOpen: noop,
                  open: false,
                  trigger: "Open",
                }),
                uiDropdownMenu(h, {
                  items: [{ label: "Copy", value: "copy" }],
                  key: "dd",
                  onClose: noop,
                  onOpen: noop,
                  onSelect: noop,
                  open: false,
                  trigger: "Actions",
                }),
                uiSelect(h, {
                  items: [{ label: "System", value: "system" }],
                  key: "sel",
                  onChange: noop,
                  onClose: noop,
                  onOpen: noop,
                  open: false,
                  value: "system",
                }),
                uiTooltip(h, {
                  key: "tip",
                  label: "Copy link",
                  onClose: noop,
                  onOpen: noop,
                  open: false,
                  trigger: "?",
                }),
                uiCommand(h, {
                  items: [{ group: "Nav", id: "home", label: "Go to Home" }],
                  key: "cmd",
                  onClose: noop,
                  onQueryChange: noop,
                  onSelect: noop,
                  open: false,
                  query: "",
                }),
                uiSiteFooter(h, {
                  brandHref: "/",
                  columns: [
                    {
                      label: "Product",
                      links: [{ href: "/pricing/", label: "Pricing" }],
                    },
                  ],
                  copyright: "Peal",
                }),
              ),
            ),
        });

        const { html } = yield* HtmlServer.renderToHtml(Showcase, {});

        expect(html).toContain('data-slot="site-header"');
        expect(html).toContain('data-slot="product-showcase"');
        expect(html).toContain('data-slot="bar-chart"');
        expect(html).toContain('data-slot="line-chart"');
        expect(html).toContain('data-slot="table"');
        expect(html).toContain('data-slot="emoji-picker"');
        expect(html).toContain('data-slot="calendar"');
        expect(html).toContain('data-slot="brand-field"');
        expect(html).toContain('data-slot="site-footer"');
        expect(html).not.toContain('data-slot="popover-popup"');
        expect(html).not.toMatch(/\bdark:[a-z]/u);
      }),
    );
  });

  it("ConnectMenuIsland keeps its popover unmounted until opened and closes on toggle", async () => {
    const props = {
      clients: [
        { href: "https://example.com/claude", icon: "claude" as const, name: "Claude" },
        { href: "https://example.com/cursor", icon: "cursor" as const, name: "Cursor" },
      ],
      label: "Connect Peal",
      place: "hero" as const,
    };

    const ssr = await Effect.runPromise(HtmlServer.renderToHtml(ConnectMenuIsland, props));

    expect(ssr.html).toContain("Connect Peal");
    expect(ssr.html).not.toContain('role="dialog"');
    expect(ssr.html).not.toContain('role="menuitem"');
    expect(ssr.html).not.toContain("Claude");

    await runPlay(
      Effect.gen(function* testConnectMenu() {
        const play = yield* HtmlPlay.make(ConnectMenuIsland, props);
        const trigger = HtmlLocator.role("button", { name: "Connect Peal" });
        const popup = HtmlLocator.role("dialog");

        yield* play.expect(popup).toBeAbsent();

        yield* play.click(trigger);
        yield* play.expect(popup).toExist();
        yield* play.expect(HtmlLocator.role("menuitem", { name: "Claude" })).toExist();

        yield* play.click(trigger);
        yield* play.expect(popup).toBeAbsent();
      }),
    );
  });
});
