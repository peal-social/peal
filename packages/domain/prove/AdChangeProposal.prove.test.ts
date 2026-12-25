import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { hasInvalidMetaSpecialAdCategories, missingMetaEuDsaDisclosure } from "@peal/shared/Ads";
import * as Effect from "effect/Effect";
import { AdChangeProposal } from "../src/ads/AdChangeProposal.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("AdChangeProposal formal SMT proofs (Prove)", () => {
  it.effect(
    "proves AdChangeProposal aggregate commands preserve human-approver invariant and irreversible reject/rollback",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(AdChangeProposal, {
          // Whether Meta Special Ad Category / EU DSA validation rejects a proposal may go either
          // way: the aggregate invariants hold in both cases.
          opaque: [hasInvalidMetaSpecialAdCategories, missingMetaEuDsaDisclosure],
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
              "RecordAdChangeCurrentBudget",
              "MarkAdChangeRolledBack",
              "MarkAdChangeRollbackFailed",
            ],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
