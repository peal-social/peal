import { assert, describe, it } from "@effect/vitest";
import { AdAccountId, ApiKeyId, UserId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { applyAdsViewData } from "../src/api/DomainRpcClient.ts";
import { adsView } from "../src/features/ads/AdsView.ts";
import type {
  SampleAdAccount,
  SampleChangeProposal,
  SampleWorkspace,
} from "../src/state/WorkspaceData.ts";
import { makeEmptyWorkspaceRecord } from "../src/state/WorkspaceData.ts";

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });

const account: SampleAdAccount = {
  currency: "USD",
  currentMonthSpendCents: 0,
  dailyBudgetCapCents: 100_000,
  id: "ad_card",
  monthlySpendCeilingCents: 10_000_000,
  name: "Synthetic Meta Ads",
  network: "meta",
  status: "writesApproved",
};

const proposal: SampleChangeProposal = {
  adAccountId: "ad_card",
  campaignId: null,
  currentDailyBudgetCents: 40_000,
  currentValue: "400.00 USD/day",
  estimatedDailySpendDeltaCents: 10_000,
  field: "budget: $4 → $5",
  id: "prop_card",
  kind: "updateBudget",
  linkedPostId: null,
  network: "meta",
  proposedByKind: "agent",
  proposedByLabel: 'an agent (API key "Ads bot")',
  proposedDailyBudgetCents: 50_000,
  proposedValue: "$5/day",
  rationale: "Synthetic rationale",
  status: "pendingApproval",
  targetRef: "camp_running",
  verificationNote: null,
};

const renderCard = (shown: SampleChangeProposal, shownAccount = account) => {
  const Probe = Html.component({
    message: ProbeMessage,
    model: Schema.Null,
    name: "AdProposalCardProbe",
  }).make({
    init: ($) => $.set(null),
    update: { Noop: ($) => $.model },
    view: (h) =>
      adsView(h, {
        accounts: [shownAccount],
        activeMetric: "spend",
        activeTab: "queue",
        boostPost: null,
        campaigns: [],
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
        proposals: [shown],
      }),
  });

  return Effect.map(HtmlServer.renderToHtml(Probe, {}), (rendered) => rendered.html);
};

describe("ad proposal card", () => {
  it.effect("shows the budget that runs, the current one, the target, and the proposer", () =>
    Effect.gen(function* () {
      const html = yield* renderCard(proposal);
      assert.include(html, "$400");
      assert.include(html, "Approve $500/day");
      assert.include(html, "camp_running");
      assert.include(html, 'Proposed by an agent (API key "Ads bot")');
      // Text the proposer chose must not stand next to the button as if it were the amount.
      assert.notInclude(html, "$5/day");
      assert.notInclude(html, "$4 → $5");
    }),
  );

  it.effect("shows a negative keyword exactly as it is added", () =>
    Effect.gen(function* () {
      const html = yield* renderCard({
        ...proposal,
        kind: "addNegativeKeyword",
        proposedValue: "[toy robot, diy kit]",
      });
      assert.include(html, "[toy robot, diy kit]");
      const list = yield* renderCard({
        ...proposal,
        kind: "addNegativeKeyword",
        proposedValue: '["toy robot","diy kit"]',
      });
      // The ad network gets this text as one keyword, so the card can't show two.
      assert.include(list.replaceAll("&quot;", '"'), '["toy robot","diy kit"]');
    }),
  );

  it.effect("blocks a change without a confirmed current budget", () =>
    Effect.gen(function* () {
      const { currentDailyBudgetCents: _unread, ...unread } = proposal;
      const unconfirmed = yield* renderCard(unread);

      assert.include(unconfirmed, "Current budget not confirmed");
      assert.include(unconfirmed, 'aria-disabled="true"');
    }),
  );

  it.effect("warns about a large step or a full month, and leaves the approval possible", () =>
    Effect.gen(function* () {
      const jump = yield* renderCard({ ...proposal, proposedDailyBudgetCents: 90_000 });
      const month = yield* renderCard(proposal, { ...account, monthlySpendCeilingCents: 200_000 });

      assert.include(jump, "May change too much in 24 hours");
      assert.notInclude(jump, 'aria-disabled="true"');
      assert.include(month, "May go past the monthly ceiling");
      assert.notInclude(month, 'aria-disabled="true"');
    }),
  );

  it.effect("blocks a lower budget that is still above the max daily budget", () =>
    Effect.gen(function* () {
      const html = yield* renderCard(
        { ...proposal, currentDailyBudgetCents: 30_000, proposedDailyBudgetCents: 20_000 },
        { ...account, dailyBudgetCapCents: 10_000 },
      );

      assert.include(html, "max daily budget of $100");
      assert.include(html, 'aria-disabled="true"');
    }),
  );
});

describe("what became of an ad change", () => {
  it.effect("says why it failed, in the ad network's words", () =>
    Effect.gen(function* () {
      const html = yield* renderCard({
        ...proposal,
        failureReason: "Budget below the minimum",
        status: "failed",
      });
      assert.include(html, "Budget below the minimum");
      assert.include(html, "This change didn't go through");
    }),
  );

  it.effect("keeps a failed rollback apart from a change that failed", () =>
    Effect.gen(function* () {
      const html = yield* renderCard({
        ...proposal,
        lastRollbackError: "Session expired",
        status: "verified",
      });
      assert.include(html, "The last rollback failed");
      assert.include(html, "Session expired");
      assert.include(html, "The change is still live.");
      assert.notInclude(html, "This change didn't go through");
    }),
  );

  it.effect("asks an owner only when nobody knows whether it ran", () =>
    Effect.gen(function* () {
      const unknown = yield* renderCard({
        ...proposal,
        failureReason: "The connection dropped",
        status: "outcomeUnknown",
      });
      assert.include(unknown, "Resolve outcome");
      assert.include(unknown, "The connection dropped");
      assert.include(unknown, "It wasn't applied");

      const verified = yield* renderCard({ ...proposal, status: "verified" });
      assert.notInclude(verified, "Resolve outcome");
    }),
  );

  it.effect("shows the server's spend figure, and says when there is none", () =>
    Effect.gen(function* () {
      const { estimatedDailySpendDeltaCents: _delta, ...unread } = proposal;
      const known = yield* renderCard(proposal);
      const notRead = yield* renderCard(unread);
      const paused = yield* renderCard({
        ...proposal,
        estimatedDailySpendDeltaCents: 0,
        kind: "boostOrganicPost",
      });
      assert.include(known, "+$100/day");
      assert.include(notRead, "Not confirmed yet");
      assert.include(paused, "None until you resume it");
    }),
  );

  it.effect("names the campaign as the ad network does", () =>
    Effect.gen(function* () {
      const html = yield* renderCard({ ...proposal, targetName: "Winter Sale" });
      assert.include(html, "Winter Sale (camp_running)");
    }),
  );
});

describe("ad proposal proposer", () => {
  const stored = {
    adAccountId: AdAccountId.make("ad_card"),
    currentDailyBudgetCents: 40_000,
  };
  const base = makeEmptyWorkspaceRecord({ id: "ws_card", name: "Card", slug: "card" });
  const workspace: SampleWorkspace = {
    ...base,
    apiKeys: [
      {
        createdAt: "Synced",
        id: "key_ads",
        lastUsedAt: "Active",
        name: "Ads bot",
        prefix: "peal_",
        scopes: ["ads:propose"],
      },
    ],
    members: [{ email: "e@peal.example", id: "usr_ed", name: "Edda", role: "editor" }],
  };
  const {
    estimatedDailySpendDeltaCents: _delta,
    proposedByKind: _kind,
    failureReason: _reason,
    lastRollbackError: _rollbackError,
    targetName: _targetName,
    ...withoutProposer
  } = proposal;
  type Row = Parameters<typeof applyAdsViewData>[2]["proposals"][string];
  const mapProposer = (
    who: Pick<Row, "proposedByCredentialId" | "proposedByKind" | "proposedByUserId">,
  ) =>
    applyAdsViewData(workspace, workspace, {
      accounts: {},
      proposals: { prop_who: { ...withoutProposer, ...stored, ...who } },
    }).changeProposals.map((mapped) => [mapped.proposedByKind, mapped.proposedByLabel]);

  it("names the agent's key or the team member the server recorded", () => {
    assert.deepEqual(
      mapProposer({
        proposedByCredentialId: ApiKeyId.make("key_ads"),
        proposedByKind: "agent",
        proposedByUserId: UserId.make("usr_owner"),
      }),
      [["agent", 'an agent (API key "Ads bot")']],
    );
    assert.deepEqual(
      mapProposer({ proposedByKind: "member", proposedByUserId: UserId.make("usr_ed") }),
      [["member", "Edda"]],
    );
  });

  it("says when the proposer is unknown instead of naming the viewer", () => {
    const mapped = applyAdsViewData(workspace, workspace, {
      accounts: {},
      proposals: { prop_old: { ...withoutProposer, ...stored } },
    }).changeProposals[0];

    assert.isNull(mapped?.proposedByKind);
    assert.strictEqual(mapped?.proposedByLabel, "an unknown proposer");
  });
});
