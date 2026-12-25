import * as InMemory from "@alchemy.run/domain/InMemory";
import { describe, expect, it } from "@effect/vitest";
import { AdAccountId, AdChangeProposalId, ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  AdAccount,
  ConfigureAdAccountWrites,
  ConnectAdAccount,
  SyncAdAccountMonthSpend,
} from "../src/ads/AdAccount.aggregate.ts";
import {
  AdChangeProposal,
  AdChangeProposalState,
  ApproveAdChange,
  ApproveAdChangeDecision,
  ProposeAdChange,
} from "../src/ads/AdChangeProposal.aggregate.ts";
import { AdExecutor, Ads, AdsHandlers } from "../src/ads/Ads.model.ts";
import { PublishDispatcher } from "../src/publishing/PublishDispatcher.external.ts";
import { apiKeyMember, humanMember, system } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";

const workspaceId = WorkspaceId.make("ws_meta_compliance");
const ownerId = UserId.make("usr_meta_owner");
const agentKeyId = ApiKeyId.make("key_meta_agent");
const adAccountId = AdAccountId.make("ad_meta_1");

const owner = humanMember(workspaceId, ownerId, "owner", true, {
  entitlements: { activeSocialAccountCount: 0, maxSocialAccounts: null },
  remainingDaysInMonth: 31,
});
const agent = apiKeyMember(workspaceId, ownerId, "owner", agentKeyId, ["ads:read", "ads:propose"]);

interface RecordedApplyCall {
  readonly dsaBeneficiary?: string;
  readonly dsaPayor?: string;
  readonly kind: string;
  readonly proposalId: string;
  readonly specialAdCategories?: readonly string[];
  readonly targetCountries?: readonly string[];
}

const makeMetaComplianceHarness = () => {
  const applyCalls: RecordedApplyCall[] = [];

  const executor = AdExecutor.toLayer(
    Effect.succeed({
      applyAndVerify: (args) =>
        Effect.sync(() => {
          applyCalls.push({
            ...(args.dsaBeneficiary !== undefined ? { dsaBeneficiary: args.dsaBeneficiary } : {}),
            ...(args.dsaPayor !== undefined ? { dsaPayor: args.dsaPayor } : {}),
            kind: args.kind,
            proposalId: args.proposalId,
            ...(args.specialAdCategories !== undefined
              ? { specialAdCategories: args.specialAdCategories }
              : {}),
            ...(args.targetCountries !== undefined
              ? { targetCountries: args.targetCountries }
              : {}),
          });

          return {
            liveVerifiedValue: "meta_camp_created:PAUSED",
            previousValueSnapshot: "delete:meta_camp_created",
          };
        }),
      readCampaignBudget: (args) =>
        Effect.succeed({ active: false, budgetRef: args.targetRef, dailyBudgetCents: 0 }),
      rollbackChange: () => Effect.succeed({ reverted: true }),
    }),
  );

  const dispatcher = PublishDispatcher.toLayer(
    Effect.succeed({
      cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
      emitWebhook: () => Effect.succeed({ queued: true }),
      emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
      enqueueLiveVerification: () => Effect.succeed({ queued: true }),
      enqueueScheduledPublish: () => Effect.succeed({ queued: true }),
    }),
  );

  const memory = InMemory.make({ manual: true });
  const layer = Ads.layer(AdsHandlers).pipe(
    Layer.provide(Layer.mergeAll(executor, dispatcher, memory.layer)),
  );
  const settle = memory.control.drain;

  const setupAccount = Effect.gen(function* () {
    const accounts = yield* AdAccount;
    yield* accounts
      .send(
        new ConnectAdAccount({
          adAccountId,
          currency: "EUR",
          defaultAttributionWindow: "1d_view_7d_click",
          displayName: "Northstar EU Meta Ads",
          externalAccountId: "act_987654321",
          network: "meta",
          vaultRef: "vault:meta:eu",
          workspaceId,
        }),
      )
      .pipe(Effect.provideService(CurrentActor, owner));
    yield* accounts
      .send(
        new SyncAdAccountMonthSpend({
          adAccountId,
          currency: "EUR",
          currentMonthSpendCents: 0,
          running: { budgets: [], readAtMs: Date.UTC(2026, 11, 21, 9) },
          workspaceId,
        }),
      )
      .pipe(Effect.provideService(CurrentActor, system("ads-sync")));
    yield* accounts
      .send(
        new ConfigureAdAccountWrites({
          adAccountId,
          currency: "EUR",
          dailyBudgetCapCents: 100_000,
          enableWrites: true,
          monthlySpendCeilingCents: 3_100_000,
          workspaceId,
        }),
      )
      .pipe(Effect.provideService(CurrentActor, owner));
    yield* settle;
  });

  return { applyCalls, layer, settle, setupAccount };
};

describe("Meta Ads Special Ad Categories and EU DSA domain compliance", () => {
  it.effect(
    "forwards Special Ad Categories, custom target countries, and EU DSA beneficiary/payor through proposal state and AdExecutor",
    () => {
      const harness = makeMetaComplianceHarness();

      return Effect.gen(function* () {
        yield* harness.setupAccount;
        const proposals = yield* AdChangeProposal;
        const approve = yield* ApproveAdChangeDecision;

        const proposalId = AdChangeProposalId.make("prop_meta_eu_housing");
        yield* proposals
          .send(
            new ProposeAdChange({
              adAccountId,
              campaignId: null,
              currentValue: "None",
              dsaBeneficiary: "Northstar Europe SAS",
              dsaPayor: "Northstar Holdings SAS",
              estimatedDailySpendDeltaCents: 5000,
              field: "boostDailyBudgetUsd",
              kind: "boostOrganicPost",
              linkedPostId: null,
              network: "meta",
              proposalId,
              proposedDailyBudgetCents: 5000,
              proposedValue: "Paris Housing Launch",
              rationale: "Boost apartment listing announcement in France.",
              specialAdCategories: ["HOUSING"],
              targetCountries: ["FR"],
              targetRef: "12345_67890",
              workspaceId,
            }),
          )
          .pipe(Effect.provideService(CurrentActor, agent));
        yield* harness.settle;

        const proposalState = yield* proposals.get(AdChangeProposal.ref(proposalId));
        expect(proposalState).toMatchObject({
          _tag: "Existing",
          dsaBeneficiary: "Northstar Europe SAS",
          dsaPayor: "Northstar Holdings SAS",
          specialAdCategories: ["HOUSING"],
          targetCountries: ["FR"],
        });

        yield* approve
          .send(
            new ApproveAdChange({
              adAccountId,
              expectedDailyBudgetCents: 5000,
              proposalId,
              workspaceId,
            }),
          )
          .pipe(Effect.provideService(CurrentActor, owner));
        yield* harness.settle;

        expect(harness.applyCalls).toEqual([
          {
            dsaBeneficiary: "Northstar Europe SAS",
            dsaPayor: "Northstar Holdings SAS",
            kind: "boostOrganicPost",
            proposalId,
            specialAdCategories: ["HOUSING"],
            targetCountries: ["FR"],
          },
        ]);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "rejects Meta proposals targeting EU/EEA territories without both dsaBeneficiary and dsaPayor",
    () => {
      const harness = makeMetaComplianceHarness();

      return Effect.gen(function* () {
        yield* harness.setupAccount;
        const proposals = yield* AdChangeProposal;

        const missingBoth = yield* proposals
          .send(
            new ProposeAdChange({
              adAccountId,
              campaignId: null,
              currentValue: "None",
              estimatedDailySpendDeltaCents: 5000,
              field: "boostDailyBudgetUsd",
              kind: "boostOrganicPost",
              linkedPostId: null,
              network: "meta",
              proposalId: AdChangeProposalId.make("prop_eu_missing_both"),
              proposedDailyBudgetCents: 5000,
              proposedValue: "EU Boost Missing DSA",
              rationale: "Target France without DSA fields.",
              targetCountries: ["FR"],
              targetRef: "12345_11111",
              workspaceId,
            }),
          )
          .pipe(Effect.provideService(CurrentActor, agent), Effect.result);

        expect(Result.isFailure(missingBoth)).toBe(true);
        if (Result.isFailure(missingBoth)) {
          expect(missingBoth.failure._tag).toBe("Forbidden");
          if (missingBoth.failure._tag === "Forbidden") {
            expect(missingBoth.failure.reason).toContain("dsaBeneficiary");
          }
        }

        const missingPayor = yield* proposals
          .send(
            new ProposeAdChange({
              adAccountId,
              campaignId: null,
              currentValue: "None",
              dsaBeneficiary: "Northstar Norway AS",
              estimatedDailySpendDeltaCents: 5000,
              field: "boostDailyBudgetUsd",
              kind: "boostOrganicPost",
              linkedPostId: null,
              network: "meta",
              proposalId: AdChangeProposalId.make("prop_eea_missing_payor"),
              proposedDailyBudgetCents: 5000,
              proposedValue: "EEA Boost Missing Payor",
              rationale: "Target Norway without dsaPayor.",
              targetCountries: ["NO"],
              targetRef: "12345_22222",
              workspaceId,
            }),
          )
          .pipe(Effect.provideService(CurrentActor, agent), Effect.result);

        expect(Result.isFailure(missingPayor)).toBe(true);
        if (Result.isFailure(missingPayor)) {
          expect(missingPayor.failure._tag).toBe("Forbidden");
          if (missingPayor.failure._tag === "Forbidden") {
            expect(missingPayor.failure.reason).toContain("dsaPayor");
          }
        }

        const conflictingNone = yield* proposals
          .send(
            new ProposeAdChange({
              adAccountId,
              campaignId: null,
              currentValue: "None",
              estimatedDailySpendDeltaCents: 5000,
              field: "campaign",
              kind: "createPausedCampaign",
              linkedPostId: null,
              network: "meta",
              proposalId: AdChangeProposalId.make("prop_conflicting_none"),
              proposedDailyBudgetCents: 5000,
              proposedValue: "Mixed Categories",
              rationale: "Invalid mix of NONE and HOUSING.",
              specialAdCategories: ["HOUSING", "NONE"],
              targetRef: "new",
              workspaceId,
            }),
          )
          .pipe(Effect.provideService(CurrentActor, agent), Effect.result);

        expect(Result.isFailure(conflictingNone)).toBe(true);
        if (Result.isFailure(conflictingNone)) {
          expect(conflictingNone.failure._tag).toBe("Forbidden");
          if (conflictingNone.failure._tag === "Forbidden") {
            expect(conflictingNone.failure.reason).toContain("NONE");
          }
        }
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect(
    "keeps legacy persisted AdChangeProposalState snapshots and omitted compliance fields 100% backwards-compatible",
    () => {
      const harness = makeMetaComplianceHarness();

      return Effect.gen(function* () {
        // Legacy persisted snapshot without specialAdCategories / targetCountries / dsaBeneficiary / dsaPayor
        const decodedLegacy = Schema.decodeSync(AdChangeProposalState)({
          _tag: "Existing",
          adAccountId: "ad_meta_1",
          approvedBy: null,
          approvedDailyCapCents: 0,
          campaignId: null,
          currentValue: "None",
          estimatedDailySpendDeltaCents: 5000,
          field: "boostDailyBudgetUsd",
          kind: "boostOrganicPost",
          linkedPostId: null,
          liveVerifiedValue: null,
          network: "meta",
          previousValueSnapshot: null,
          proposalId: "prop_legacy_snapshot",
          proposedByKind: "agent",
          proposedDailyBudgetCents: 5000,
          proposedValue: "Legacy Boost",
          rationale: "Pre-upgrade proposal snapshot.",
          status: "pendingApproval",
          targetRef: "12345_99999",
          workspaceId: "ws_meta_compliance",
        });

        expect(decodedLegacy._tag).toBe("Existing");
        if (decodedLegacy._tag === "Existing") {
          expect(decodedLegacy.specialAdCategories).toBeUndefined();
          expect(decodedLegacy.targetCountries).toBeUndefined();
          expect(decodedLegacy.dsaBeneficiary).toBeUndefined();
          expect(decodedLegacy.dsaPayor).toBeUndefined();
        }

        // Legacy ProposeAdChange omitting all 4 new optional fields still executes cleanly
        yield* harness.setupAccount;
        const proposals = yield* AdChangeProposal;
        const approve = yield* ApproveAdChangeDecision;

        const legacyProposalId = AdChangeProposalId.make("prop_legacy_us");
        yield* proposals
          .send(
            new ProposeAdChange({
              adAccountId,
              campaignId: null,
              currentValue: "None",
              estimatedDailySpendDeltaCents: 2500,
              field: "boostDailyBudgetUsd",
              kind: "boostOrganicPost",
              linkedPostId: null,
              network: "meta",
              proposalId: legacyProposalId,
              proposedDailyBudgetCents: 2500,
              proposedValue: "Legacy US Boost",
              rationale: "Legacy boost without new compliance keys.",
              targetRef: "12345_55555",
              workspaceId,
            }),
          )
          .pipe(Effect.provideService(CurrentActor, agent));
        yield* harness.settle;

        yield* approve
          .send(
            new ApproveAdChange({
              adAccountId,
              expectedDailyBudgetCents: 2500,
              proposalId: legacyProposalId,
              workspaceId,
            }),
          )
          .pipe(Effect.provideService(CurrentActor, owner));
        yield* harness.settle;

        expect(harness.applyCalls).toEqual([
          {
            kind: "boostOrganicPost",
            proposalId: legacyProposalId,
          },
        ]);
      }).pipe(Effect.provide(harness.layer));
    },
  );
});
