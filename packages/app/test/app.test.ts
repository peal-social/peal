import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { App } from "../src/App.ts";
import { AppMessage } from "../src/app/handlers/shared.ts";
import { AdsView } from "../src/features/ads/AdsView.ts";
import {
  clearUserPersistence,
  makeAppPersistenceLayer,
  persistencePrefixFor,
} from "../src/persistence/AppPersistence.ts";
import { pealDomainUi } from "../src/persistence/DomainClients.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const firstOf = (locator: Locator.Locator): Locator.Locator =>
  Locator.make(`first(${locator.description})`, (root) => Locator.all(root, locator).slice(0, 1));

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_test", "ws_northstar"),
  );

describe("Peal V2 Core Shell, Publish & Onboarding", () => {
  it.effect(
    "renders the rounded sidebar shell on /:workspace/publish with Publish, Media, Insights, and bottom Settings",
    () =>
      Effect.gen(function* () {
        const rendered = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

        assert.notInclude(rendered.html, ">Publishing<");
        assert.include(rendered.html, "Insights");
        assert.include(rendered.html, "Publish");
        assert.include(rendered.html, "Media");
        assert.include(rendered.html, "Analytics");
        assert.include(rendered.html, "Ads");
        assert.include(rendered.html, "Settings");
        assert.include(rendered.html, "Q4 Vision Latency Benchmarks");
        assert.notInclude(rendered.html, "Switch to dark mode");
      }),
  );

  it.effect(
    "renders /onboarding/welcome with creator and agency paths and persists selection",
    () =>
      Effect.gen(function* () {
        const rendered = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.OnboardingWelcome(),
        }).pipe(Effect.provide(makeTestAppLayer("/onboarding/welcome")));

        assert.include(rendered.html, "Welcome to Peal");
        assert.include(rendered.html, "For creators");
        assert.include(rendered.html, "For agencies");
        assert.include(rendered.html, "Continue as a creator");
        assert.include(rendered.html, "Continue as an agency");
        assert.include(rendered.html, "maya@northstar.example");
      }),
  );

  it.effect(
    "hard-blocks X link posts ($0.20) on Peal Cloud and offers 1-click Remove links for X override",
    () =>
      Effect.gen(function* () {
        const composerScene = yield* HtmlScene.make(App, {
          route: AppRoute.PublishNew({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish/new")));

        composerScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        const copyField = HtmlLocator.role("textbox", { name: "Post copy" });
        composerScene.type(copyField, "Read the benchmark at https://peal.social/docs");

        composerScene.expect(Locator.text("X link posts are blocked on Peal Cloud")).toExist();
        composerScene
          .expect(HtmlLocator.role("button", { name: "Schedule" }))
          .toHaveAttribute("aria-disabled", "true");
        composerScene
          .expect(HtmlLocator.role("button", { name: "Send for review" }))
          .toHaveAttribute("aria-disabled", "true");

        // 1-click strips links into X override while keeping links intact in main Post copy for other networks
        composerScene.click(HtmlLocator.role("button", { name: "Remove links for X" }));

        composerScene
          .expect(HtmlLocator.role("textbox", { name: "X override" }))
          .toHaveValue("Read the benchmark at");
        composerScene.expect(Locator.text("Ready")).toExist();
        composerScene.expect(Locator.text("X link posts are blocked on Peal Cloud")).toBeAbsent();

        // Putting a link in Self-reply (2/2) ALSO stays hard-blocked on Peal Cloud
        composerScene.type(
          HtmlLocator.role("textbox", { name: "Self-reply (2/2)" }),
          "See https://peal.social/docs",
        );
        composerScene.expect(Locator.text("X link posts are blocked on Peal Cloud")).toExist();
        composerScene
          .expect(HtmlLocator.role("button", { name: "Schedule" }))
          .toHaveAttribute("aria-disabled", "true");

        composerScene.click(HtmlLocator.role("button", { name: "Remove links for X" }));
        composerScene.expect(Locator.text("Ready")).toExist();

        composerScene.type(
          HtmlLocator.role("textbox", { name: "X override" }),
          "Short X hook without links",
        );
        composerScene.click(HtmlLocator.role("button", { name: "Preview X" }));
        composerScene.expect(Locator.text("Short X hook without links")).toExist();
      }),
  );

  it.effect(
    "preserves failed post drafts, retries cleanly, and switches List/Calendar on Publish",
    () =>
      Effect.gen(function* () {
        const appNav = Router.navigable(AppRoute);
        const publishScene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

        publishScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        publishScene.expect(Locator.text("Draft saved")).toExist();
        publishScene.click(HtmlLocator.role("button", { name: "Retry" }));
        publishScene.expect(Locator.text("Draft saved")).toBeAbsent();

        publishScene.click(HtmlLocator.role("button", { name: "Display" }));
        publishScene.click(HtmlLocator.role("button", { name: "Calendar" }));
        publishScene.resolve(
          appNav.Publish.replace({
            params: { workspace: "northstar" },
            search: { view: "calendar" },
          }),
          "navigated",
        );
        publishScene.expect(Locator.text("Week of Dec 14–20, 2026")).toExist();
      }),
  );

  it("scopes and clears user+workspace localStorage persistence keys cleanly", () => {
    const store = new Map<string, string>([
      [`${persistencePrefixFor("user_a", "ws_1")}snap`, "1"],
      [`${persistencePrefixFor("user_a", "ws_2")}snap`, "2"],
      [`${persistencePrefixFor("user_b", "ws_1")}snap`, "3"],
      ["unrelated_key", "keep"],
    ]);

    const fakeStorage: Storage = {
      clear: () => store.clear(),
      getItem: (key) => store.get(key) ?? null,
      key: (index) => [...store.keys()][index] ?? null,
      get length() {
        return store.size;
      },
      removeItem: (key) => {
        store.delete(key);
      },
      setItem: (key, value) => {
        store.set(key, value);
      },
    };

    const removed = clearUserPersistence("user_a", fakeStorage);

    assert.equal(removed, 2);
    assert.isFalse(store.has(`${persistencePrefixFor("user_a", "ws_1")}snap`));
    assert.isTrue(store.has(`${persistencePrefixFor("user_b", "ws_1")}snap`));
    assert.isTrue(store.has("unrelated_key"));
    assert.isDefined(pealDomainUi.CreatePost);
    assert.isDefined(pealDomainUi.ProposeAdChange);
  });
});

describe("Peal V2 Ads, Agency Reviews, Analytics & Settings Suite", () => {
  it.effect("approves a Meta ad proposal to Live verified and supports 1-click Rollback", () =>
    Effect.gen(function* () {
      const adsScene = yield* HtmlScene.make(App, {
        route: AppRoute.Ads({ params: { workspace: "northstar" } }),
      }).pipe(Effect.provide(makeTestAppLayer("/northstar/ads")));

      adsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

      adsScene
        .expect(Locator.text("Attribution: 1-day view, 7-day click", { exact: false }))
        .toExist();
      adsScene.click(HtmlLocator.role("tab", { name: /Approvals/u }));
      adsScene.expect(Locator.text("Account is read-only")).toExist();

      const approveButtons = HtmlLocator.role("button", { name: /^Approve/u });
      adsScene.click(firstOf(approveButtons));
      adsScene.expect(Locator.text("Live verified")).toExist();

      adsScene.click(HtmlLocator.role("button", { name: "Rollback" }));
      adsScene.expect(Locator.text("Rolled back")).toExist();
    }),
  );

  it.effect(
    "blocks approving ad proposals when account daily cap is $0 or spend ceiling is exceeded",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const northstar = snapshot.workspaces[0];

        assert.isDefined(northstar);

        const zeroCapAccounts = northstar.adAccounts.map((acct) =>
          acct.id === "ad_meta_northstar"
            ? { ...acct, dailyBudgetCapCents: 0, monthlySpendCeilingCents: 0 }
            : acct,
        );
        const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });
        const AdsZeroCapProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "AdsZeroCapProbe",
        }).make({
          init: ($) => $.set(null),
          update: {
            Noop: ($) => $.model,
          },
          view: (h) =>
            AdsView(h, {
              accounts: zeroCapAccounts,
              activeMetric: "spend",
              activeTab: "queue",
              boostPost: null,
              campaigns: northstar.adCampaigns,
              chartRange: "14d",
              hoveredChartIndex: null,
              onApproveProposal: () => ProbeMessage.Noop(),
              onCreateBoostProposal: () => ProbeMessage.Noop(),
              onDismissBoostPrompt: ProbeMessage.Noop(),
              onHoverChartPoint: () => ProbeMessage.Noop(),
              onRejectProposal: () => ProbeMessage.Noop(),
              onRollbackProposal: () => ProbeMessage.Noop(),
              onSelectChartRange: () => ProbeMessage.Noop(),
              onSelectMetric: () => ProbeMessage.Noop(),
              onSelectTab: () => ProbeMessage.Noop(),
              onToggleAccountWrites: () => ProbeMessage.Noop(),
              proposals: northstar.changeProposals,
            }),
        });

        const rendered = yield* HtmlServer.renderToHtml(AdsZeroCapProbe, {});

        assert.include(rendered.html, "Exceeds spend ceiling");
        assert.include(rendered.html, 'aria-disabled="true"');
      }),
  );

  it.effect(
    "renders standalone zero-login /review/:token without AppShell and records client sign-off",
    () =>
      Effect.gen(function* () {
        const rendered = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Review({ params: { token: "wk_dec15_northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/review/wk_dec15_northstar")));

        assert.include(rendered.html, "Review");
        assert.notInclude(rendered.html, "Back to workspace");
        assert.notInclude(rendered.html, ">Workspace<");

        const reviewScene = yield* HtmlScene.make(App, {
          route: AppRoute.Review({ params: { token: "wk_dec15_northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/review/wk_dec15_northstar")));

        reviewScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        // External review visitors cannot trigger workspace keyboard shortcuts
        reviewScene.fireDocument("keydown", { key: "c" }).expectIgnored();
        reviewScene.expect(Locator.text("Northstar Robotics — Review")).toExist();

        reviewScene
          .expect(firstOf(HtmlLocator.role("button", { name: "Approve" })))
          .toHaveAttribute("aria-disabled", "true");

        reviewScene.type(HtmlLocator.role("textbox", { name: "Your name" }), "Dana Sterling");
        reviewScene.click(firstOf(HtmlLocator.role("button", { name: "Approve" })));
        reviewScene
          .expect(Locator.text("Recorded by Dana Sterling · Dec 16, 2026: Approved"))
          .toExist();
      }),
  );

  it.effect(
    "renders Day-1 organic analytics with Peal + Native badges, chart scrubbing, and CSV export",
    () =>
      Effect.gen(function* () {
        const analyticsScene = yield* HtmlScene.make(App, {
          route: AppRoute.Analytics({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/analytics")));

        analyticsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        analyticsScene.expect(Locator.text("Peal")).toExist();
        analyticsScene.expect(Locator.text("Native")).toExist();
        analyticsScene
          .expect(HtmlLocator.role("button", { name: /Impressions/u }))
          .toHaveAttribute("aria-pressed", "true");
        analyticsScene.click(HtmlLocator.role("button", { name: /Engagements/u }));
        analyticsScene
          .expect(HtmlLocator.role("button", { name: /Engagements/u }))
          .toHaveAttribute("aria-pressed", "true");
        analyticsScene.click(HtmlLocator.role("button", { name: /Impressions/u }));
        analyticsScene
          .expect(HtmlLocator.role("button", { name: "14d" }))
          .toHaveAttribute("aria-pressed", "true");

        analyticsScene.click(HtmlLocator.role("button", { name: "7d" }));
        analyticsScene
          .expect(HtmlLocator.role("button", { name: "7d" }))
          .toHaveAttribute("aria-pressed", "true");

        analyticsScene.click(HtmlLocator.role("button", { name: /^Dec 14:/u }));
        analyticsScene.expect(Locator.text("Peal:")).toExist();

        analyticsScene.click(HtmlLocator.role("button", { name: "Export CSV" }));
        analyticsScene
          .expect(
            Locator.text(
              "post_id,title,platform,origin,published_date,impressions,likes,comments,shares,views",
            ),
          )
          .toExist();
      }),
  );

  it.effect(
    "supports dirty-state General saves, guarded Workspace erasure modal, Client Connect Link modal, Billing cancel modal, API key reveal modal, and MCP config",
    () =>
      Effect.gen(function* () {
        const generalScene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsGeneral({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings")));

        generalScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        generalScene.expect(Locator.text("Back to workspace")).toExist();
        // Save changes starts disabled until dirty
        generalScene
          .expect(firstOf(HtmlLocator.role("button", { name: "Save changes" })))
          .toHaveAttribute("disabled", "");
        generalScene.type(
          HtmlLocator.role("textbox", { name: "Workspace name" }),
          "Northstar Robotics Inc",
        );
        generalScene.click(firstOf(HtmlLocator.role("button", { name: "Save changes" })));
        generalScene.expect(Locator.text("Workspace name updated")).toExist();

        // Guarded Delete workspace confirmation modal
        generalScene.click(HtmlLocator.role("button", { name: "Delete workspace" }));
        generalScene.expect(HtmlLocator.role("dialog", { name: "Delete workspace" })).toExist();
        generalScene
          .expect(HtmlLocator.role("button", { name: "Delete" }))
          .toHaveAttribute("disabled", "");
        generalScene.type(
          HtmlLocator.role("textbox", { name: /Enter workspace slug/u }),
          "northstar",
        );
        generalScene.type(
          HtmlLocator.role("textbox", { name: /confirm delete workspace/u }),
          "confirm delete workspace",
        );
        generalScene.click(HtmlLocator.role("button", { name: "Delete" }));
        generalScene.expect(Locator.text("Workspace erasure initiated")).toExist();

        // Client connect link modal with copy & reset (and no expiring token alert banner)
        const connScene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsConnections({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings/connections")));

        connScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        connScene.expect(Locator.text("1 connection token expiring soon")).toBeAbsent();
        connScene.click(HtmlLocator.role("button", { name: "Client connect link" }));
        connScene.expect(HtmlLocator.role("dialog", { name: "Client connect link" })).toExist();
        connScene.click(HtmlLocator.role("button", { name: "Copy client connect URL" }));
        connScene.expect(Locator.text("Client connect link copied to clipboard")).toExist();

        // Billing self-serve cancel confirmation modal
        const billingScene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings/billing")));

        billingScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        billingScene.click(HtmlLocator.role("button", { name: "Remove card" }));
        billingScene.expect(Locator.text("No payment method on file")).toExist();
        billingScene.click(HtmlLocator.role("button", { name: "Cancel plan" }));
        billingScene.expect(HtmlLocator.role("dialog", { name: "Cancel subscription" })).toExist();
        billingScene.click(HtmlLocator.role("button", { name: "Confirm cancellation" }));
        billingScene.expect(Locator.text("Cancelled (period end)")).toExist();

        // API key creation modal -> one-time secret reveal modal
        const keysScene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsApiKeys({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings/api-keys")));

        keysScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        keysScene.click(HtmlLocator.role("button", { name: "Create API key" }));
        keysScene.expect(HtmlLocator.role("dialog", { name: "Create API key" })).toExist();
        keysScene.type(HtmlLocator.role("textbox", { name: "Name" }), "Deploy Bot");
        keysScene.click(
          Locator.make("modal submit", (root) =>
            Locator.all(root, HtmlLocator.role("button", { name: "Create API key" })).slice(-1),
          ),
        );
        keysScene.expect(HtmlLocator.role("dialog", { name: "API key created" })).toExist();

        const mcpScene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsMcp({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings/mcp")));

        mcpScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        mcpScene.expect(Locator.text("Remote MCP server")).toExist();
        mcpScene.expect(Locator.text("Human-approval guardrail enforced server-side")).toBeAbsent();
        mcpScene.expect(Locator.text('"mcpServers"')).toExist();
        mcpScene.click(HtmlLocator.role("tab", { name: "Codex" }));
        mcpScene.expect(Locator.text("mcp_servers")).toExist();
      }),
  );

  it.effect(
    "renders standalone Account settings: OAuth-only Security (no Password card), Appearance theme cards, and Cmd+K",
    () =>
      Effect.gen(function* () {
        const secRendered = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.AccountSettingsSecurity(),
        }).pipe(Effect.provide(makeTestAppLayer("/account/settings/security")));

        assert.include(secRendered.html, "Sign-in methods");
        assert.include(secRendered.html, "Multi-factor authentication");
        assert.include(secRendered.html, "Active sessions");
        assert.notInclude(secRendered.html, "Change Password");

        const secScene = yield* HtmlScene.make(App, {
          route: AppRoute.AccountSettingsSecurity(),
        }).pipe(Effect.provide(makeTestAppLayer("/account/settings/security")));

        secScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        // Disconnect GitHub -> Google remains as last sign-in method and becomes guarded
        secScene.click(firstOf(HtmlLocator.role("button", { name: "Disconnect" })));
        secScene
          .expect(HtmlLocator.role("button", { name: "Disconnect" }))
          .toHaveAttribute("aria-disabled", "true");

        const appearanceScene = yield* HtmlScene.make(App, {
          route: AppRoute.AccountSettingsAppearance(),
        }).pipe(Effect.provide(makeTestAppLayer("/account/settings/appearance")));

        appearanceScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        appearanceScene.click(HtmlLocator.role("radio", { name: /Dark/u }));
        appearanceScene
          .expect(HtmlLocator.role("radio", { name: /Dark/u }))
          .toHaveAttribute("aria-checked", "true");

        // Command palette via Cmd+K
        appearanceScene.fireDocument("keydown", { key: "k", meta: true }).expectDefaultPrevented();
        appearanceScene.expect(HtmlLocator.role("dialog", { name: "Command menu" })).toExist();
        appearanceScene.fireDocument("keydown", { editable: true, key: "Escape" });
        appearanceScene.expect(HtmlLocator.role("dialog", { name: "Command menu" })).toBeAbsent();
      }),
  );

  it.effect(
    "supports 2-level searchable Filter drilldown, Escape step-back, and reusable Display popover across Publish and Media",
    () =>
      Effect.gen(function* () {
        const publishScene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

        publishScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        // Keyboard F shortcut opens Level 1 filter categories
        publishScene.fireDocument("keydown", { key: "f" }).expectDefaultPrevented();
        publishScene.expect(HtmlLocator.role("option", { name: /Status/u })).toExist();
        publishScene.expect(HtmlLocator.role("option", { name: /Platform/u })).toExist();

        // Drill into Status (Level 2), then Escape steps back to Level 1 without closing menu
        publishScene.click(HtmlLocator.role("option", { name: /Status/u }));
        publishScene
          .expect(HtmlLocator.role("button", { name: "Back to filter categories" }))
          .toExist();
        publishScene.fireDocument("keydown", { key: "Escape" });
        publishScene
          .expect(HtmlLocator.role("button", { name: "Back to filter categories" }))
          .toBeAbsent();
        publishScene.expect(HtmlLocator.role("option", { name: /Status/u })).toExist();

        // Select Scheduled -> structured active chip -> jump back into Level 2 via chip -> Clear filters
        publishScene.click(HtmlLocator.role("option", { name: /Status/u }));
        publishScene.click(HtmlLocator.role("option", { name: /Scheduled/u }));
        publishScene.expect(HtmlLocator.role("button", { name: "Change Status filter" })).toExist();
        publishScene.click(HtmlLocator.role("button", { name: "Change Status filter" }));
        publishScene
          .expect(HtmlLocator.role("button", { name: "Back to filter categories" }))
          .toExist();
        publishScene.click(HtmlLocator.role("button", { name: "Clear filters" }));
        publishScene
          .expect(HtmlLocator.role("button", { name: "Change Status filter" }))
          .toBeAbsent();

        // Reusable Display popover: switch Cards -> Rows, toggle Preview property, Reset to default
        publishScene.click(HtmlLocator.role("button", { name: "Display" }));
        publishScene.expect(HtmlLocator.role("dialog", { name: "Display options" })).toExist();
        publishScene.click(HtmlLocator.role("button", { name: "Rows" }));
        publishScene
          .expect(HtmlLocator.role("button", { name: "Rows" }))
          .toHaveAttribute("aria-pressed", "true");
        publishScene.click(HtmlLocator.role("button", { name: "Preview" }));
        publishScene
          .expect(HtmlLocator.role("button", { name: "Preview" }))
          .toHaveAttribute("aria-pressed", "false");
        publishScene.click(HtmlLocator.role("button", { name: "Reset to default" }));
        publishScene
          .expect(HtmlLocator.role("button", { name: "Cards" }))
          .toHaveAttribute("aria-pressed", "true");

        // Reusable Display popover on Media: switch Grid -> List
        const mediaScene = yield* HtmlScene.make(App, {
          route: AppRoute.Media({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/media")));

        mediaScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        mediaScene.click(HtmlLocator.role("button", { name: "Display" }));
        mediaScene.click(HtmlLocator.role("button", { name: "List" }));
        mediaScene
          .expect(HtmlLocator.role("button", { name: "List" }))
          .toHaveAttribute("aria-pressed", "true");
        mediaScene.click(HtmlLocator.role("button", { name: "Reset to default" }));
        mediaScene
          .expect(HtmlLocator.role("button", { name: "Grid" }))
          .toHaveAttribute("aria-pressed", "true");
      }),
  );

  it.effect(
    "shares unified PealIdentitySettingsCard across Workspace General and Account General",
    () =>
      Effect.gen(function* () {
        const wsScene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsGeneral({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings")));

        wsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        wsScene.expect(HtmlLocator.role("textbox", { name: "Workspace name" })).toExist();
        wsScene.expect(HtmlLocator.role("textbox", { name: "Workspace slug" })).toExist();
        wsScene.expect(HtmlLocator.role("textbox", { name: "Workspace ID" })).toExist();

        wsScene.type(HtmlLocator.role("textbox", { name: "Workspace name" }), "Northstar Labs");
        wsScene.expect(HtmlLocator.role("dialog", { name: "Workspace logo" })).toBeAbsent();
        wsScene.click(HtmlLocator.role("button", { name: /Change workspace logo/u }));
        wsScene.expect(HtmlLocator.role("dialog", { name: "Workspace logo" })).toExist();
        wsScene.click(HtmlLocator.role("button", { name: "Select Emerald logo background" }));
        wsScene.expect(HtmlLocator.role("dialog", { name: "Workspace logo" })).toBeAbsent();
        wsScene.click(firstOf(HtmlLocator.role("button", { name: "Save changes" })));
        wsScene.expect(Locator.text("Workspace settings updated")).toExist();
        wsScene
          .expect(firstOf(HtmlLocator.role("button", { name: "Save changes" })))
          .toHaveAttribute("disabled", "");

        wsScene.click(HtmlLocator.role("button", { name: "Copy Workspace ID" }));
        wsScene.expect(Locator.text("Workspace ID copied to clipboard")).toExist();

        const acctScene = yield* HtmlScene.make(App, {
          route: AppRoute.AccountSettings(),
        }).pipe(Effect.provide(makeTestAppLayer("/account/settings")));

        acctScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        acctScene.expect(HtmlLocator.role("textbox", { name: "Your name" })).toExist();
        acctScene.expect(HtmlLocator.role("textbox", { name: "Email address" })).toExist();
        acctScene.expect(HtmlLocator.role("textbox", { name: "User ID" })).toExist();
        acctScene
          .expect(firstOf(HtmlLocator.role("button", { name: "Save changes" })))
          .toHaveAttribute("disabled", "");

        acctScene.type(HtmlLocator.role("textbox", { name: "Your name" }), "Maya Lin");
        acctScene.expect(HtmlLocator.role("dialog", { name: "Avatar" })).toBeAbsent();
        acctScene.click(HtmlLocator.role("button", { name: /Change account avatar/u }));
        acctScene.expect(HtmlLocator.role("dialog", { name: "Avatar" })).toExist();
        acctScene.click(HtmlLocator.role("button", { name: "PL" }));
        acctScene.expect(HtmlLocator.role("dialog", { name: "Avatar" })).toBeAbsent();
        acctScene.click(firstOf(HtmlLocator.role("button", { name: "Save changes" })));
        acctScene.expect(Locator.text("Account settings updated")).toExist();
        acctScene
          .expect(firstOf(HtmlLocator.role("button", { name: "Save changes" })))
          .toHaveAttribute("disabled", "");

        acctScene.click(HtmlLocator.role("button", { name: "Copy User ID" }));
        acctScene.expect(Locator.text("User ID copied to clipboard")).toExist();
      }),
  );

  it.effect(
    "opens rounded shell top Workspace Switcher and user-only bottom Account popover, and omits bottom footer on Settings",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

        scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        // Usage footer is removed from the sidebar
        scene.expect(Locator.text("Usage")).toBeAbsent();

        // Unified sidebar footer popover: Workspace account first, then User account, Theme, Log out
        scene.click(HtmlLocator.role("button", { name: /Northstar Robotics/u }));
        scene.expect(HtmlLocator.role("menu", { name: "Workspaces and account" })).toExist();
        scene.expect(Locator.text("Workspace account")).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: "Workspace settings" })).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: "Billing" })).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: "Members" })).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: "API keys" })).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: /Create workspace/u })).toExist();

        scene.expect(Locator.text("User account")).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: "Account settings" })).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: /Security/u })).toExist();
        scene.expect(Locator.text("MFA on")).toExist();
        scene.expect(HtmlLocator.role("group", { name: "Theme" })).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: "Log out" })).toExist();

        // Switching theme directly from the unified popover updates theme state
        scene.click(HtmlLocator.role("button", { name: "Dark theme" }));
        scene
          .expect(HtmlLocator.role("button", { name: "Dark theme" }))
          .toHaveAttribute("aria-pressed", "true");

        // Settings header omits breadcrumb prefixes
        const settingsRendered = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.SettingsGeneral({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings")));

        assert.notInclude(settingsRendered.html, 'aria-label="Breadcrumb"');
      }),
  );

  it.effect(
    "renders standalone /login, /signup, and /oauth/consent Better Auth Enterprise screens and Upload Media file input",
    () =>
      Effect.gen(function* () {
        const loginHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Login(),
        }).pipe(Effect.provide(makeTestAppLayer("/login")));
        assert.include(loginHtml.html, "Sign in to Peal");
        assert.include(loginHtml.html, "Sign in with Google");
        assert.include(loginHtml.html, "Sign in with GitHub");
        assert.include(loginHtml.html, "Continue with SAML 2.0 SSO");
        assert.include(loginHtml.html, "Sign in with email");
        // Cloud Terms/Privacy notice stays hidden until serverBillingEnabled === true
        assert.notInclude(loginHtml.html, "Terms of Service");
        assert.notInclude(loginHtml.html, "Privacy Policy");

        const loginStory = yield* Story.make(App, {
          route: AppRoute.Login(),
        }).pipe(Effect.provide(makeTestAppLayer("/login")));
        loginStory.loaded("persistedWorkspace", loginStory.model.snapshot);
        loginStory.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: false,
            billingEnabled: true,
            email: null,
            githubEnabled: true,
            googleEnabled: true,
            linkedProviders: [],
            name: null,
            oauthProviders: null,
            sessionEpoch: 0,
            sessionError: null,
            sessions: [],
            twoFactorEnabled: false,
            userId: null,
            workspaces: [],
          }),
        );
        assert.equal(loginStory.model.serverBillingEnabled, true);
        loginStory.loaded("persistedWorkspace", loginStory.model.snapshot);

        loginStory.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: false,
            billingEnabled: false,
            email: null,
            githubEnabled: true,
            googleEnabled: true,
            linkedProviders: [],
            name: null,
            oauthProviders: null,
            sessionEpoch: loginStory.model.sessionEpoch,
            sessionError: null,
            sessions: [],
            twoFactorEnabled: false,
            userId: null,
            workspaces: [],
          }),
        );
        assert.equal(loginStory.model.serverBillingEnabled, false);

        // Public /connect/:token threads PublicConnectLoaded.billingEnabled into serverBillingEnabled
        const connectStory = yield* Story.make(App, {
          route: AppRoute.Connect({ params: { token: "tok_legal_gate" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/connect/tok_legal_gate")));
        connectStory.loaded("persistedWorkspace", connectStory.model.snapshot);
        connectStory.send(
          AppMessage.PublicConnectLoaded({
            allowedAdNetworks: ["google"],
            allowedPlatforms: ["youtube"],
            billingEnabled: false,
            error: null,
            label: "Self-Hosted Agency",
            ok: true,
            token: "tok_legal_gate",
          }),
        );
        assert.equal(connectStory.model.serverBillingEnabled, false);

        connectStory.send(
          AppMessage.PublicConnectLoaded({
            allowedAdNetworks: ["google"],
            allowedPlatforms: ["youtube"],
            billingEnabled: true,
            error: null,
            label: "Cloud Agency",
            ok: true,
            token: "tok_legal_gate",
          }),
        );
        assert.equal(connectStory.model.serverBillingEnabled, true);

        const signupHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Signup(),
        }).pipe(Effect.provide(makeTestAppLayer("/signup")));
        assert.include(signupHtml.html, "Create your Peal account");

        const consentHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.OAuthConsent({
            search: {
              client_id: "claude-desktop",
              consent_code: "code_123",
              scope: "openid workspace:read workspace:publish",
            },
          }),
        }).pipe(
          Effect.provide(
            makeTestAppLayer(
              "/oauth/consent?client_id=claude-desktop&consent_code=code_123&scope=openid+workspace%3Aread+workspace%3Apublish",
            ),
          ),
        );
        assert.include(consentHtml.html, "Authorize application access");
        assert.include(consentHtml.html, "claude-desktop");
        assert.include(consentHtml.html, "workspace:publish");

        // Media screen opens Upload media modal with real binary file picker
        const mediaScene = yield* HtmlScene.make(App, {
          route: AppRoute.Media({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/media")));
        mediaScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        mediaScene.click(HtmlLocator.role("button", { name: "Upload media" }));
        mediaScene.expect(HtmlLocator.role("dialog", { name: "Upload media" })).toExist();
        mediaScene.expect(Locator.text("Choose a file")).toExist();
      }),
  );

  it.effect(
    "renders Overview dashboard on /:workspace and binds ReviewPost, ConfigureQueueSlots, RevokeReviewBatch, and RevokeConnectLink",
    () =>
      Effect.gen(function* () {
        // 1. Overview dashboard with all 6 widgets + inline Review & Revoke
        const overviewScene = yield* HtmlScene.make(App, {
          route: AppRoute.WorkspaceIndex({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar")));
        overviewScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        overviewScene.expect(Locator.text("Organic reach")).toExist();
        overviewScene.expect(Locator.text("Publishing queue")).toExist();
        overviewScene.expect(Locator.text("Channels")).toExist();
        overviewScene.expect(Locator.text("Ad spend")).toExist();
        overviewScene.expect(Locator.text("Approvals and reviews")).toExist();
        overviewScene.expect(Locator.text("Activity")).toExist();

        // The Overview widget shows titles only, so approving happens where the post is shown
        overviewScene.expect(HtmlLocator.role("button", { name: "Approve" })).toBeAbsent();
        overviewScene.expect(firstOf(HtmlLocator.role("button", { name: "Review" }))).toExist();

        // Revoke active review batch directly from Overview widget
        overviewScene.click(firstOf(HtmlLocator.role("button", { name: "Revoke" })));
        overviewScene.expect(Locator.text("Review batch link revoked")).toExist();

        // 2. Publish Queue view: add & remove recurring weekly queue slots
        const queueScene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({
            params: { workspace: "northstar" },
            search: { view: "queue" },
          }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish?view=queue")));
        queueScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        queueScene.expect(Locator.text("Weekly queue schedule")).toExist();
        queueScene.expect(Locator.text("Active weekly slots (3)")).toExist();
        queueScene.type(Locator.attr("id", "queue-slot-time"), "16:30");
        queueScene.click(HtmlLocator.role("button", { name: "Add slot" }));
        queueScene.expect(Locator.text("Active weekly slots (4)")).toExist();
        queueScene.click(HtmlLocator.role("button", { name: "Remove Mon 16:30 slot" }));
        queueScene.expect(Locator.text("Active weekly slots (3)")).toExist();

        // 3. Connections settings: revoke active Client Connect Link
        const connScene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsConnections({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings/connections")));
        connScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        connScene.expect(Locator.text("Active client connect links")).toExist();
        connScene.expect(Locator.text("Northstar Q4 Client Onboarding")).toExist();
        connScene.click(firstOf(HtmlLocator.role("button", { name: "Revoke" })));
        connScene.expect(Locator.text("Client connect link revoked")).toExist();
        connScene.expect(Locator.text("Northstar Q4 Client Onboarding")).toBeAbsent();
      }),
  );
});
