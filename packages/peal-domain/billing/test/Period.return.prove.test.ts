import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Return } from "../src/Period/Return.decision.ts";
import { periodDecisionProblems } from "./period-proof.ts";
import { proofLimit } from "./proof.ts";

// ReturnUsage proved by the solver for every state and input the schemas allow:
// a give-back never takes a count below zero (`Period.CountsNeverBelowZero`),
// preserves every customer invariant, and keeps the state inside its schema.
// (`Period.NeverBelowZero` is proved for Period's own commands in
// `Period.own.prove.test.ts`: `chargeOf` divides by the rate card's unit, which
// the prover does not read.)

const source = new URL("../src/Period/Return.decision.ts", import.meta.url);

describe("a book's counts never go below zero", () => {
  it.effect(
    "through ReturnUsage",
    () =>
      Effect.gen(function* () {
        const rules = yield* Prove.decisionReport(Return, { source });
        expect(periodDecisionProblems(rules)).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofLimit,
  );
});
