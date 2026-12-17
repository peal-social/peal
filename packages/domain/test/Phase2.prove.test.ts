import * as Prove from "@alchemy.run/domain/Prove";
import * as BunServices from "@effect/platform-bun/BunServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { AdAccount } from "../src/ads/AdAccount.aggregate.ts";
import {
  AdChangeProposal,
  ApproveAdChangeDecision,
} from "../src/ads/AdChangeProposal.aggregate.ts";
import { MediaAsset } from "../src/publishing/MediaAsset.aggregate.ts";
import { WebhookEndpoint } from "../src/publishing/QueueAndWebhooks.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("Phase 2 formal SMT proofs (Prove)", () => {
  it.effect(
    "proves AdAccount keeps daily cap <= monthly ceiling and drops vault & caps on disconnect",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(AdAccount, {
          source: at("src/ads/AdAccount.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            ["DailyCapNeverExceedsMonthlyCeiling", "DisconnectedAccountDropsVaultAndCaps"],
            [
              "ConnectAdAccount",
              "ConfigureAdAccountWrites",
              "SyncAdAccountMonthSpend",
              "DisconnectAdAccount",
            ],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    proofTimeoutMs,
  );

  it.effect(
    "proves AdChangeProposal aggregate commands preserve human-approver invariant and irreversible reject/rollback",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(AdChangeProposal, {
          source: at("src/ads/AdChangeProposal.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            [
              "ApprovedOrVerifiedAlwaysHasHumanApprover",
              "RejectedProposalStaysRejected",
              "RolledBackProposalStaysRolledBack",
            ],
            [
              "ProposeAdChange",
              "RejectAdChange",
              "MarkAdChangeVerified",
              "MarkAdChangeFailed",
              "RollbackAdChange",
            ],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    proofTimeoutMs,
  );

  it.effect(
    "proves ApproveAdChangeDecision enforces interactive human approval within spend cap across AdAccount and AdChangeProposal",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.decisionReport(ApproveAdChangeDecision, {
          source: at("src/ads/AdChangeProposal.aggregate.ts"),
        });

        expect(report.schema._tag === "Proved" || report.schema._tag === "Bounded").toBe(true);

        const requiredRules = [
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
      }).pipe(Effect.provide(BunServices.layer)),
    proofTimeoutMs,
  );

  it.effect(
    "proves MediaAsset deleted state stays deleted",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(MediaAsset, {
          source: at("src/publishing/MediaAsset.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            ["DeletedMediaStaysDeleted"],
            ["ReserveMediaUpload", "MarkMediaReady", "MarkMediaFailed", "DeleteMediaAsset"],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    proofTimeoutMs,
  );

  it.effect(
    "proves WebhookEndpoint revoked state stays revoked",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(WebhookEndpoint, {
          source: at("src/publishing/QueueAndWebhooks.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            ["RevokedWebhookStaysRevoked"],
            ["RegisterWebhookEndpoint", "RevokeWebhookEndpoint"],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    proofTimeoutMs,
  );
});
