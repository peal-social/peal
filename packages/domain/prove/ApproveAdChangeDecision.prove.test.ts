import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { passesMonthlyCeiling } from "@peal/shared/Ads";
import * as Effect from "effect/Effect";
import {
  budgetBaselineOver24h,
  changesWaitingBefore,
  dailyBudgetBefore,
  exceeds24hBudgetChange,
  isConfirmedBudget,
  isOverlapping,
  isSharedBudget,
  reachedCampaignCreationLimit,
  rememberBudgetChange,
  rememberCampaignCreated,
  reportConfirmedBudget,
  spendsSharedBudget,
  totalDailyBudgetWhile,
} from "../src/ads/AdAccount.aggregate.ts";
import { ApproveAdChangeDecision } from "../src/ads/AdChangeProposal.aggregate.ts";
import { proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("ApproveAdChangeDecision formal SMT proofs (Prove)", () => {
  it.effect(
    "proves ApproveAdChangeDecision enforces interactive human approval within spend cap across AdAccount and AdChangeProposal",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.decisionReport(ApproveAdChangeDecision, {
          // Whether a limit refuses an approval may go either way: the rules hold in both.
          opaque: [
            budgetBaselineOver24h,
            changesWaitingBefore,
            dailyBudgetBefore,
            exceeds24hBudgetChange,
            isConfirmedBudget,
            isOverlapping,
            isSharedBudget,
            passesMonthlyCeiling,
            reachedCampaignCreationLimit,
            rememberBudgetChange,
            rememberCampaignCreated,
            reportConfirmedBudget,
            spendsSharedBudget,
            totalDailyBudgetWhile,
          ],
          source: at("src/ads/AdChangeProposal.aggregate.ts"),
        });

        expect(report.schema._tag === "Proved" || report.schema._tag === "Bounded").toBe(true);

        const requiredRules = [
          "AdAccount.CommittedSpendCoversTrackedTargets",
          "AdAccount.DailyCapNeverExceedsMonthlyCeiling",
          "AdAccount.DisconnectedAccountDropsVaultAndCaps",
          "AdChangeProposal.ApprovedOrVerifiedAlwaysHasHumanApprover",
          "AdChangeProposal.RejectedProposalStaysRejected",
          "AdChangeProposal.RolledBackProposalStaysRolledBack",
        ];

        for (const name of requiredRules) {
          const rule = report.rules.find((entry) => entry.name === name);
          expect(rule, `Expected decision rule ${name} in report`).toBeDefined();
          expect(
            rule?.verdict._tag === "Proved" || rule?.verdict._tag === "Bounded",
            `Expected ${name} to be Proved or Bounded, got ${JSON.stringify(rule?.verdict)}`,
          ).toBe(true);
        }
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
