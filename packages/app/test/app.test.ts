import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { App } from "../src/App.ts";
import { appendToast, buildChartDateLabels } from "../src/app/AppHelpers.ts";
import { AppMessage } from "../src/app/handlers/shared.ts";
import { adsView } from "../src/features/ads/AdsView.ts";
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
    makeAppPersistenceLayer({ userId: "user_test", workspaceId: "ws_northstar" }),
  );

describe("toast text", () => {
  it("doesn't say its title again when the server's message starts with it", () => {
    const descriptionOf = (description: string) =>
      appendToast([], 1, "That didn't work", "danger", description)[0]?.description;

    assert.equal(descriptionOf("That didn't work. Try again."), "Try again.");
    assert.isUndefined(descriptionOf("That didn't work."));
    assert.equal(descriptionOf("Peal can't be reached."), "Peal can't be reached.");
  });
});

describe("Peal Core Shell, Publish & Onboarding", () => {
  it.effect(
    "renders the rounded sidebar shell on /:workspace/publish with one flat list of pages",
    () =>
      Effect.gen(function* () {
        const rendered = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

        assert.notInclude(rendered.html, ">Publishing<");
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
        assert.include(rendered.html, "My own accounts");
        assert.include(rendered.html, "Client accounts");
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

        composerScene.expect(Locator.text("X posts can't have links")).toExist();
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
        composerScene.expect(Locator.text("Fix before scheduling", { exact: false })).toBeAbsent();
        composerScene
          .expect(Locator.text("X posts can't have links", { exact: false }))
          .toBeAbsent();

        // Putting a link in Self-reply (2/2) ALSO stays hard-blocked on Peal Cloud
        composerScene.type(
          HtmlLocator.role("textbox", { name: "Self-reply (2/2)" }),
          "See https://peal.social/docs",
        );
        composerScene.expect(Locator.text("X posts can't have links")).toExist();
        composerScene
          .expect(HtmlLocator.role("button", { name: "Schedule" }))
          .toHaveAttribute("aria-disabled", "true");

        composerScene.click(HtmlLocator.role("button", { name: "Remove links for X" }));
        composerScene.expect(Locator.text("Fix before scheduling", { exact: false })).toBeAbsent();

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
        publishScene
          .expect(Locator.text("Facebook rate limit (code 32). Draft preserved."))
          .toExist();
        publishScene.click(HtmlLocator.role("button", { name: "Retry" }));
        publishScene
          .expect(Locator.text("Facebook rate limit (code 32). Draft preserved.", { exact: false }))
          .toBeAbsent();

        publishScene.click(HtmlLocator.role("tab", { name: "Calendar" }));
        publishScene.resolve(
          appNav.Publish.replace({
            params: { workspace: "northstar" },
            search: { view: "calendar" },
          }),
          "navigated",
        );
        publishScene.expect(Locator.text("Dec 14–20, 2026")).toExist();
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

describe("Peal Ads, Agency Reviews, Analytics & Settings Suite", () => {
  it.effect("approves a Meta ad proposal to Live verified and supports 1-click Rollback", () =>
    Effect.gen(function* () {
      const adsScene = yield* HtmlScene.make(App, {
        route: AppRoute.Ads({ params: { workspace: "northstar" } }),
      }).pipe(Effect.provide(makeTestAppLayer("/northstar/ads")));

      adsScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

      adsScene.expect(Locator.text("1-day view, 7-day click", { exact: false })).toExist();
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

        const zeroCapAccounts = northstar.adAccounts.map((account) =>
          account.id === "ad_meta_northstar"
            ? { ...account, dailyBudgetCapCents: 0, monthlySpendCeilingCents: 0 }
            : account,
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
            adsView(h, {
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
              onChangeBoostDraft: () => ProbeMessage.Noop(),
              onResolveOutcome: () => ProbeMessage.Noop(),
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
    "renders standalone zero-login /review/:token without appShell and records client sign-off",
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
        reviewScene.expect(Locator.text("Review for Northstar Robotics")).toExist();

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
          .expect(HtmlLocator.role("tab", { name: /Impressions/u }))
          .toHaveAttribute("aria-selected", "true");
        analyticsScene.click(HtmlLocator.role("tab", { name: /Engagements/u }));
        analyticsScene
          .expect(HtmlLocator.role("tab", { name: /Engagements/u }))
          .toHaveAttribute("aria-selected", "true");
        analyticsScene.click(HtmlLocator.role("tab", { name: /Impressions/u }));
        analyticsScene
          .expect(HtmlLocator.role("button", { name: "14d" }))
          .toHaveAttribute("aria-pressed", "true");

        analyticsScene.click(HtmlLocator.role("button", { name: "7d" }));
        analyticsScene
          .expect(HtmlLocator.role("button", { name: "7d" }))
          .toHaveAttribute("aria-pressed", "true");

        const today = buildChartDateLabels("7d").at(-1) ?? "";
        analyticsScene.click(HtmlLocator.role("button", { name: new RegExp(`^${today}:`, "u") }));
        analyticsScene.expect(Locator.text("Peal:", { exact: false })).toExist();

        analyticsScene.click(HtmlLocator.role("button", { name: "Export CSV" }));
        analyticsScene.expect(Locator.text("CSV downloaded", { exact: false })).toExist();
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
        generalScene.expect(HtmlLocator.role("link", { name: /Back from Settings/u })).toExist();
        // Save changes shows up once there is something to save
        generalScene.expect(HtmlLocator.role("button", { name: "Save changes" })).toBeAbsent();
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
        generalScene.type(HtmlLocator.role("textbox", { name: /to confirm/u }), "northstar");
        generalScene.click(HtmlLocator.role("button", { name: "Delete" }));
        generalScene.expect(Locator.text("Deletion started")).toExist();

        // Client connect link modal with copy & reset (and no expiring token alert banner)
        const connScene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsConnections({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings/connections")));

        connScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        connScene
          .expect(Locator.text("1 connection token expiring soon", { exact: false }))
          .toBeAbsent();
        connScene.click(HtmlLocator.role("button", { name: "Client link" }));
        connScene.expect(HtmlLocator.role("dialog", { name: "Client link" })).toExist();
        connScene.click(HtmlLocator.role("button", { name: "Copy Client link" }));
        connScene.expect(Locator.text("Client link copied to clipboard")).toExist();

        // Billing self-serve cancel confirmation modal
        const billingScene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings/billing")));

        billingScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        billingScene.click(HtmlLocator.role("button", { name: "Remove card" }));
        billingScene.expect(Locator.text("No payment method")).toExist();
        billingScene.click(HtmlLocator.role("button", { name: "Cancel plan" }));
        billingScene.expect(HtmlLocator.role("dialog", { name: "Cancel subscription" })).toExist();
        billingScene.click(HtmlLocator.role("button", { name: "Confirm cancellation" }));
        billingScene
          .expect(Locator.text("Ends with the current billing period", { exact: false }))
          .toExist();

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
        keysScene.expect(HtmlLocator.role("dialog", { name: /^API key/u })).toExist();

        const mcpScene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsMcp({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings/mcp")));

        mcpScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        mcpScene.expect(HtmlLocator.role("textbox", { name: "MCP server URL" })).toExist();
        mcpScene
          .expect(Locator.text("Human-approval guardrail enforced server-side", { exact: false }))
          .toBeAbsent();
        mcpScene.expect(Locator.text('"mcpServers"')).toExist();
        mcpScene.click(HtmlLocator.role("tab", { name: "Codex" }));
        mcpScene.expect(Locator.text("mcp_servers")).toExist();
      }),
  );

  it.effect(
    "renders standalone Account settings: OAuth-only Security (no Password card), Appearance theme, and Cmd+K",
    () =>
      Effect.gen(function* () {
        const secRendered = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.AccountSettingsSecurity(),
        }).pipe(Effect.provide(makeTestAppLayer("/account/settings/security")));

        assert.include(secRendered.html, "Sign-in methods");
        assert.include(secRendered.html, "Two-factor authentication");
        assert.include(secRendered.html, "Sessions");
        assert.notInclude(secRendered.html, "Change Password");

        const secScene = yield* HtmlScene.make(App, {
          route: AppRoute.AccountSettingsSecurity(),
        }).pipe(Effect.provide(makeTestAppLayer("/account/settings/security")));

        secScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        // Disconnect GitHub -> Google remains as last sign-in method and becomes guarded
        secScene.click(firstOf(HtmlLocator.role("button", { name: /^Disconnect/u })));
        secScene
          .expect(HtmlLocator.role("button", { name: /^Disconnect/u }))
          .toHaveAttribute("aria-disabled", "true");

        const appearanceScene = yield* HtmlScene.make(App, {
          route: AppRoute.AccountSettingsAppearance(),
        }).pipe(Effect.provide(makeTestAppLayer("/account/settings/appearance")));

        appearanceScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        appearanceScene.click(HtmlLocator.role("button", { name: "Dark" }));
        appearanceScene
          .expect(HtmlLocator.role("button", { name: "Dark" }))
          .toHaveAttribute("aria-pressed", "true");

        // Command palette via Cmd+K
        appearanceScene.fireDocument("keydown", { key: "k", meta: true }).expectDefaultPrevented();
        appearanceScene.expect(HtmlLocator.role("dialog", { name: "Command menu" })).toExist();
        appearanceScene.fireDocument("keydown", { editable: true, key: "Escape" });
        appearanceScene.expect(HtmlLocator.role("dialog", { name: "Command menu" })).toBeAbsent();
      }),
  );

  it.effect(
    "filters Publish and Media with one select each and clears them from the empty state",
    () =>
      Effect.gen(function* () {
        const publishScene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

        publishScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        publishScene.expect(Locator.text("Q4 Vision Latency Benchmarks")).toExist();
        publishScene.change(Locator.attr("id", "publish-status-filter"), "failed");
        publishScene
          .expect(Locator.text("Q4 Vision Latency Benchmarks", { exact: false }))
          .toBeAbsent();
        publishScene.expect(Locator.text("Cold-Storage LiDAR Housing Launch")).toExist();
        publishScene.change(Locator.attr("id", "publish-platform-filter"), "tiktok");
        publishScene.expect(Locator.text("No matching posts")).toExist();
        publishScene.click(HtmlLocator.role("button", { name: "Clear filters" }));
        publishScene.expect(Locator.text("Q4 Vision Latency Benchmarks")).toExist();

        const mediaScene = yield* HtmlScene.make(App, {
          route: AppRoute.Media({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/media")));

        mediaScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        mediaScene.change(Locator.attr("id", "media-kind-filter"), "document");
        mediaScene.expect(Locator.text("q4-benchmark-carousel.pdf")).toExist();
        mediaScene.expect(Locator.text("lidar-enclosure-4x5.jpg", { exact: false })).toBeAbsent();
      }),
  );

  it.effect(
    "saves the workspace and account identity, and hides Save until something changes",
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
        wsScene.click(HtmlLocator.role("button", { name: "Emerald" }));
        wsScene.click(firstOf(HtmlLocator.role("button", { name: "Save changes" })));
        wsScene.expect(Locator.text("Workspace settings updated")).toExist();
        wsScene.expect(HtmlLocator.role("button", { name: "Save changes" })).toBeAbsent();

        wsScene.click(HtmlLocator.role("button", { name: "Copy Workspace ID" }));
        wsScene.expect(Locator.text("Workspace ID copied to clipboard")).toExist();

        const acctScene = yield* HtmlScene.make(App, {
          route: AppRoute.AccountSettings(),
        }).pipe(Effect.provide(makeTestAppLayer("/account/settings")));

        acctScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        acctScene.expect(HtmlLocator.role("textbox", { name: "Your name" })).toExist();
        acctScene.expect(Locator.text("maya@northstar.example")).toExist();
        acctScene.expect(HtmlLocator.role("textbox", { name: "User ID" })).toExist();
        acctScene.expect(HtmlLocator.role("button", { name: "Save changes" })).toBeAbsent();

        acctScene.type(HtmlLocator.role("textbox", { name: "Your name" }), "Maya Lin");
        acctScene.click(HtmlLocator.role("button", { name: "PL" }));
        acctScene.click(firstOf(HtmlLocator.role("button", { name: "Save changes" })));
        acctScene.expect(Locator.text("Account settings updated")).toExist();
        acctScene.expect(HtmlLocator.role("button", { name: "Save changes" })).toBeAbsent();

        acctScene.click(HtmlLocator.role("button", { name: "Copy User ID" }));
        acctScene.expect(Locator.text("User ID copied to clipboard")).toExist();
      }),
  );

  it.effect("opens the workspace menu with the workspaces, account settings, and log out", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(App, {
        route: AppRoute.Publish({ params: { workspace: "northstar" } }),
      }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

      scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

      // Usage footer is removed from the sidebar
      scene.expect(Locator.text("Usage", { exact: false })).toBeAbsent();

      scene.click(HtmlLocator.role("button", { name: /Northstar Robotics/u }));
      scene.expect(HtmlLocator.role("menu", { name: "Workspaces and account" })).toExist();
      scene.expect(HtmlLocator.role("menuitem", { name: "Northstar Robotics" })).toExist();
      scene.expect(HtmlLocator.role("menuitem", { name: "New workspace" })).toExist();
      scene.expect(HtmlLocator.role("menuitem", { name: "Account settings" })).toExist();
      scene.expect(HtmlLocator.role("menuitem", { name: "Log out" })).toExist();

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
        assert.include(loginHtml.html, "Continue with SSO");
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
        assert.include(consentHtml.html, "Connect an app");
        assert.include(consentHtml.html, "claude-desktop");
        assert.include(consentHtml.html, "workspace:publish");

        // Media screen opens Upload media modal with real binary file picker
        const mediaScene = yield* HtmlScene.make(App, {
          route: AppRoute.Media({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/media")));
        mediaScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        mediaScene.click(HtmlLocator.role("button", { name: "Upload media" }));
        mediaScene.expect(HtmlLocator.role("dialog", { name: "Upload media" })).toExist();
        mediaScene.expect(Locator.attr("id", "modal-upload-file")).toHaveAttribute("type", "file");
      }),
  );

  it.effect(
    "renders Overview on /:workspace and binds ConfigureQueueSlots, RevokeReviewBatch, and RevokeConnectLink",
    () =>
      Effect.gen(function* () {
        // 1. Overview with its 6 widgets
        const overviewScene = yield* HtmlScene.make(App, {
          route: AppRoute.WorkspaceIndex({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar")));
        overviewScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        overviewScene.expect(Locator.text("Reach")).toExist();
        overviewScene.expect(Locator.text("Queue")).toExist();
        overviewScene.expect(Locator.text("Connections")).toExist();
        overviewScene.expect(Locator.text("Ad spend")).toExist();
        overviewScene.expect(Locator.text("Approvals")).toExist();
        overviewScene.expect(Locator.text("Activity")).toExist();

        // The Overview widget shows titles only, so approving happens where the post is shown
        overviewScene.expect(HtmlLocator.role("button", { name: "Approve" })).toBeAbsent();

        // The link sent to a client is revoked where all links are listed
        const reviewScene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({
            params: { workspace: "northstar" },
            search: { view: "queue" },
          }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish?view=queue")));
        reviewScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        reviewScene.click(HtmlLocator.role("button", { name: /^Revoke/u }));
        reviewScene.expect(Locator.text("Review link revoked")).toExist();

        // 2. Publish Queue view: add & remove recurring weekly queue slots
        const queueScene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({
            params: { workspace: "northstar" },
            search: { view: "queue" },
          }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish?view=queue")));
        queueScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        queueScene.expect(Locator.text("Weekly slots")).toExist();
        queueScene.type(Locator.attr("id", "queue-slot-time"), "16:30");
        queueScene.click(HtmlLocator.role("button", { name: "Add slot" }));
        queueScene.expect(HtmlLocator.role("button", { name: "Remove Mon 16:30" })).toExist();
        queueScene.click(HtmlLocator.role("button", { name: "Remove Mon 16:30" }));
        queueScene.expect(HtmlLocator.role("button", { name: "Remove Mon 16:30" })).toBeAbsent();

        // 3. Connections settings: revoke active Client Connect Link
        const connScene = yield* HtmlScene.make(App, {
          route: AppRoute.SettingsConnections({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings/connections")));
        connScene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
        connScene.expect(Locator.text("Client links")).toExist();
        connScene.expect(Locator.text("Northstar Q4 Client Onboarding")).toExist();
        connScene.click(firstOf(HtmlLocator.role("button", { name: "Revoke" })));
        connScene.expect(Locator.text("Client link revoked")).toExist();
        connScene
          .expect(Locator.text("Northstar Q4 Client Onboarding", { exact: false }))
          .toBeAbsent();
      }),
  );
});
