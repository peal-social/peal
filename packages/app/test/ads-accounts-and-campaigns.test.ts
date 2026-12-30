import { assert, describe, it } from "@effect/vitest";
import { CalendarDay } from "@peal/shared/CalendarDay";
import { AdAccountId } from "@peal/shared/Ids";
import { formatMinorCurrency } from "@peal/ui/tokens";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { Story } from "effect/ui/testing";
import { applyAdsViewData } from "../src/api/DomainRpcClient.ts";
import { App, AppMessage } from "../src/App.ts";
import { HydrateWorkspaceCommand, ResolveAdChangeOutcomeCommand } from "../src/app/AppCommands.ts";
import { adsView } from "../src/features/ads/AdsView.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SampleAdAccount, SampleAdCampaign } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { withLiveBrowser } from "./live-browser.ts";

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });
type ViewOptions = Parameters<typeof adsView<typeof ProbeMessage.Type>>[1];

const account: SampleAdAccount = {
  currency: "USD",
  currentMonthSpendCents: 0,
  dailyBudgetCapCents: 10_000,
  externalAccountId: "1234567890",
  id: "ad_google_internal",
  loginCustomerId: "9998887777",
  monthlySpendCeilingCents: 100_000,
  name: "Synthetic Google Ads",
  network: "google",
  status: "writesApproved",
};

const campaign: SampleAdCampaign = {
  adAccountId: account.id,
  attributionWindow: "data_driven",
  attributionWindowSource: "network_default",
  clicks: 3,
  conversionAction: "all",
  conversions: 1,
  currency: "USD",
  dailyBudgetCents: 2500,
  id: "555000",
  impressions: 100,
  linkedPostId: null,
  name: "Winter Sale",
  network: "google",
  spendCents: 900,
  status: "paused",
};

const render = (options: Partial<ViewOptions>) => {
  const Probe = Html.component({
    message: ProbeMessage,
    model: Schema.Null,
    name: "AdsAccountsProbe",
  }).make({
    init: ($) => $.set(null),
    update: { Noop: ($) => $.model },
    view: (h) =>
      adsView(h, {
        accounts: [account],
        activeMetric: "spend",
        activeTab: "accounts",
        boostPost: null,
        campaigns: [campaign],
        chartRange: "7d",
        hoveredChartIndex: null,
        onApproveProposal: () => ProbeMessage.Noop(),
        onChangeAccountDailyCap: () => ProbeMessage.Noop(),
        onChangeAccountMonthlyCeiling: () => ProbeMessage.Noop(),
        onChangeBoostDraft: () => ProbeMessage.Noop(),
        onCreateBoostProposal: () => ProbeMessage.Noop(),
        onDismissBoostPrompt: ProbeMessage.Noop(),
        onHoverChartPoint: () => ProbeMessage.Noop(),
        onRejectProposal: () => ProbeMessage.Noop(),
        onResolveOutcome: () => ProbeMessage.Noop(),
        onRollbackProposal: () => ProbeMessage.Noop(),
        onSaveAccountCaps: () => ProbeMessage.Noop(),
        onSelectChartRange: () => ProbeMessage.Noop(),
        onSelectMetric: () => ProbeMessage.Noop(),
        onSelectTab: () => ProbeMessage.Noop(),
        onToggleAccountWrites: () => ProbeMessage.Noop(),
        proposals: [],
        ...options,
      }),
  });

  return Effect.map(HtmlServer.renderToHtml(Probe, {}), ({ html }) => html);
};

describe("an ad account card", () => {
  it.effect("shows the id people know, and the manager account it goes through", () =>
    Effect.gen(function* () {
      const html = yield* render({});
      assert.include(html, "123-456-7890");
      assert.include(html, "via MCC 999-888-7777");
      assert.include(html, "Max daily budget per target (USD)");

      const direct = yield* render({
        accounts: [{ ...account, loginCustomerId: account.externalAccountId }],
      });
      assert.notInclude(direct, "via MCC");
    }),
  );
});

describe("a campaign row", () => {
  it.effect("has the campaign's own name, state, budget and way of counting", () =>
    Effect.gen(function* () {
      const html = yield* render({ activeTab: "overview" });
      assert.include(html, "Winter Sale");
      assert.include(html, "Paused · All · Network default");
      assert.include(html, "$25");

      const enforced = yield* render({
        activeTab: "overview",
        campaigns: [{ ...campaign, attributionWindowSource: "upstream_enforced", status: null }],
      });
      assert.include(enforced, "All · Data-driven");
      assert.notInclude(enforced, "Paused");
    }),
  );
});

describe("the ads chart", () => {
  it.effect("has no spend line across currencies, and says why", () =>
    Effect.gen(function* () {
      const html = yield* render({
        activeTab: "overview",
        trendSeries: {
          from: CalendarDay.make("2026-12-10"),
          organic: null,
          paid: {
            spendByCurrency: ["EUR", "USD"].map((currency) => ({ currency, points: [] })),
          },
          scope: "paid",
          strictSeparationInvariant: "organic_and_paid_never_blended",
          to: CalendarDay.make("2026-12-12"),
        },
      });

      assert.include(html, "Your ad accounts spend in EUR and USD");
    }),
  );

  it.effect(
    "formats a single-currency spend trend with that series' own ISO-4217 currency in multi-currency workspaces",
    () =>
      Effect.gen(function* () {
        const html = yield* render({
          accounts: [
            {
              currency: "USD",
              currentMonthSpendCents: 0,
              dailyBudgetCapCents: 10_000,
              externalAccountId: "act_usd",
              id: "ad_usd",
              monthlySpendCeilingCents: 100_000,
              name: "Meta USD",
              network: "meta",
              status: "connectedReadOnly",
            },
            {
              currency: "JPY",
              currentMonthSpendCents: 0,
              dailyBudgetCapCents: 50_000,
              externalAccountId: "9998887777",
              id: "ad_jpy",
              monthlySpendCeilingCents: 500_000,
              name: "Google JPY",
              network: "google",
              status: "connectedReadOnly",
            },
          ],
          activeTab: "overview",
          campaigns: [
            { ...campaign, adAccountId: "ad_usd", currency: "USD", id: "cmp_usd" },
            {
              ...campaign,
              adAccountId: "ad_jpy",
              currency: "JPY",
              id: "cmp_jpy",
              network: "google",
            },
          ],
          hoveredChartIndex: 1,
          trendSeries: {
            from: CalendarDay.make("2026-12-10"),
            organic: null,
            paid: {
              spendByCurrency: [
                {
                  currency: "JPY",
                  points: [
                    {
                      clicks: 10,
                      conversionValueMinorUnits: null,
                      conversions: 1,
                      date: CalendarDay.make("2026-12-10"),
                      impressions: 100,
                      network: "google",
                      spendMinorUnits: 5000,
                    },
                    {
                      clicks: 12,
                      conversionValueMinorUnits: null,
                      conversions: 2,
                      date: CalendarDay.make("2026-12-11"),
                      impressions: 120,
                      network: "google",
                      spendMinorUnits: 6000,
                    },
                  ],
                },
              ],
            },
            scope: "paid",
            strictSeparationInvariant: "organic_and_paid_never_blended",
            to: CalendarDay.make("2026-12-12"),
          },
        });

        assert.include(html, formatMinorCurrency(6000, "JPY"));
        assert.notInclude(html, formatMinorCurrency(6000, "USD"));
      }),
  );
});

describe("an ad change nobody knows the outcome of", () => {
  it.effect("is settled with the owner's answer, and only then", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const [workspace] = snapshot.workspaces;
      const proposal = workspace?.changeProposals[0];
      assert.isDefined(workspace);
      assert.isDefined(proposal);
      const story = yield* Story.make(App, {
        route: AppRoute.Ads({ params: { workspace: "northstar" } }),
      }).pipe(
        Effect.provide([
          Router.memory({ routes: AppRoute, url: "/northstar/ads" }),
          WorkspaceSnapshotQuery.layerSample,
          makeAppPersistenceLayer({ userId: "user_outcome", workspaceId: workspace.id }),
        ]),
      );
      story.loaded("persistedWorkspace", snapshot);
      story.send(
        AppMessage.WorkspaceHydratedRemote({
          hydrationSeq: 0,
          loadedSections: ["ads"],
          syncDrafts: false,
          workspace: {
            ...workspace,
            changeProposals: [{ ...proposal, status: "outcomeUnknown" }],
          },
        }),
      );

      withLiveBrowser("/northstar/ads", () => {
        story.send(AppMessage.ResolvedAdOutcome({ outcome: "applied", proposalId: proposal.id }));
        story.resolve(
          ResolveAdChangeOutcomeCommand.make({
            outcome: "applied",
            proposalId: proposal.id,
            workspaceId: workspace.id,
          }),
          { error: "Only an owner can do this", ok: false, status: 403 },
        );
        const [current] = story.model.snapshot.workspaces;
        assert.isDefined(current);
        // A refused change reads the workspace again.
        story.resolve(HydrateWorkspaceCommand, {
          error: null,
          failedSections: [],
          loadedSections: ["ads"],
          workspace: current,
        });
        // Refused, so the card still asks.
        assert.strictEqual(
          story.model.snapshot.workspaces[0]?.changeProposals[0]?.status,
          "outcomeUnknown",
        );
      });
    }),
  );

  it("comes from the server with its reason and figures", () => {
    const workspace = makeEmptyWorkspaceRecord({ id: "ws_ads", name: "Ads", slug: "ads" });
    const {
      adAccounts: [shown],
      changeProposals: [change],
    } = applyAdsViewData(workspace, workspace, {
      accounts: {
        ad_1: {
          ceiling: { currency: "USD", dailyBudgetCapCents: 0, monthlySpendCeilingCents: 0 },
          currentMonthSpendCents: 0,
          displayName: "Synthetic",
          externalAccountId: "1234567890",
          loginCustomerId: "9998887777",
          network: "google",
          status: "connectedReadOnly",
        },
      },
      proposals: {
        prop_1: {
          adAccountId: AdAccountId.make("ad_1"),
          currentValue: "Active",
          failureReason: "The connection dropped",
          field: "status",
          kind: "pauseCampaign",
          network: "google",
          proposedValue: "Paused",
          rationale: "Synthetic",
          status: "outcomeUnknown",
          targetName: "Winter Sale",
        },
      },
    });

    assert.deepInclude(shown, { externalAccountId: "1234567890", loginCustomerId: "9998887777" });
    assert.deepInclude(change, {
      failureReason: "The connection dropped",
      status: "outcomeUnknown",
      targetName: "Winter Sale",
    });
    // Not read yet isn't the same as no change.
    assert.notProperty(change, "estimatedDailySpendDeltaCents");
  });
});
