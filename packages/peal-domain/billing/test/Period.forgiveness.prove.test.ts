import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Forgiveness } from "../src/Period/Forgiveness.decision.ts";
import { periodDecisionProblems } from "./period-proof.ts";
import { proofLimit } from "./proof.ts";

// ForgiveUsage proved by the solver for every state and input the schemas allow:
// forgiveness never takes a count below zero (`Period.CountsNeverBelowZero`),
// preserves every customer invariant, and keeps the state inside its schema.
// Runs in its own file so nightly `PEAL_PROVE_SLOW=1` shards it independently
// from `Period.return.prove.test.ts`.

const source = new URL("../src/Period/Forgiveness.decision.ts", import.meta.url);

describe("a book's counts never go below zero", () => {
  it.effect.skipIf(process.env["PEAL_PROVE_SLOW"] !== "1")(
    "through ForgiveUsage",
    () =>
      Effect.gen(function* () {
        const rules = yield* Prove.decisionReport(Forgiveness, { source });
        expect(periodDecisionProblems(rules)).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofLimit,
  );
});
