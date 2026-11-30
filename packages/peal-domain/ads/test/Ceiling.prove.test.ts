import type * as Decision from "@alchemy.run/domain/Decision";
import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Disconnection } from "../src/AdAccount/Disconnection.decision.ts";
import { Authorization } from "../src/Ceiling/Authorization.decision.ts";
import { Ceiling } from "../src/Ceiling/Ceiling.aggregate.ts";
import { Revocation } from "../src/Ceiling/Revocation.decision.ts";
import { Ledger } from "./Ceiling.ledger.ts";
import { holdsFor, proofLimit } from "./proof.ts";

// The ceiling's rules, proved by the solver for every state and input the
// schemas allow, with the commitments a list of up to two (the bound the
// prover gives a list whose length the schema leaves open). What each proof
// covers and leaves to the stories is in the package's AGENTS.md.

const at = (file: string) => new URL(`../${file}`, import.meta.url);
const rules = ["OneCommitmentPerBoost", "NothingIsAddedPastTheCeiling", "CommitmentsOnlyGoDown"];

describe("the ceiling's rules are proved", () => {
  it.effect(
    "on the ceiling's arithmetic: what Booking admits, what Activation closes, what AdjustCommitment follows",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(Ledger, { source: at("test/Ceiling.ledger.ts") });
        expect(holdsFor(report, rules, ["Admit", "Close", "AdjustCommitment"])).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofLimit,
  );

  // One report per decision: given several, the prover misses a decision
  // whose command file an earlier one's reads already loaded (see the report).
  const decisions: ReadonlyArray<readonly [Decision.Any, string]> = [
    [Authorization, "src/Ceiling/Authorization.decision.ts"],
    [Revocation, "src/Ceiling/Revocation.decision.ts"],
    [Disconnection, "src/AdAccount/Disconnection.decision.ts"],
  ];
  for (const [decision, file] of decisions) {
    it.effect(
      `on the ceiling itself, through ${decision.command.tag}`,
      () =>
        Effect.gen(function* () {
          const report = yield* Prove.report(Ceiling, {
            source: at("src/Ceiling/Ceiling.aggregate.ts"),
            decisions: [{ decision, source: at(file) }],
          });
          expect(holdsFor(report, rules, ["AdjustCommitment", decision.command.tag])).toEqual([]);
        }).pipe(Effect.provide(NodeServices.layer)),
      proofLimit,
    );
  }
});
