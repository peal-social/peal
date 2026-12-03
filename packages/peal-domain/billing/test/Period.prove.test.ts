import type * as Decision from "@alchemy.run/domain/Decision";
import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Forgiveness } from "../src/Period/Forgiveness.decision.ts";
import { Period } from "../src/Period/Period.aggregate.ts";
import { Return } from "../src/Period/Return.decision.ts";
import { holdsFor, proofLimit } from "./proof.ts";

// The book's counts, proved by the solver for every state and input the
// schemas allow: a give-back or a forgiveness never takes a count below
// zero. `NeverBelowZero` (the charge too) is proved for the book's own
// commands only: the charge comes from `chargeOf`, a division by the rate
// card's unit the prover does not read, and the prover does not carry what
// the charge's schema says into the rule (see the report). The claim's
// own rule, `ClaimUsage.NeverPastTheBound`, is in the stories: its proof
// does not finish in five minutes. The forgiveness proof takes about a
// minute and a half, so it runs with PEAL_PROVE_SLOW=1 only.

const at = (file: string) => new URL(`../src/${file}`, import.meta.url);
const own = ["SettleReport", "ClosePeriod", "ExpirePeriod"];

const proves = (decision: Decision.Any, file: string) =>
  Effect.gen(function* () {
    const report = yield* Prove.report(Period, {
      source: at("Period/Period.aggregate.ts"),
      decisions: [{ decision, source: at(file) }],
    });
    expect(holdsFor(report, ["CountsNeverBelowZero"], [...own, decision.command.tag])).toEqual([]);
    expect(holdsFor(report, ["NeverBelowZero"], own)).toEqual([]);
    // Every other rule the decision must keep: the customer's.
    const rules = yield* Prove.decisionReport(decision, { source: at(file) });
    expect(
      rules.rules
        .filter((rule) => !rule.name.startsWith("Period.") && rule.verdict._tag !== "Proved")
        .map((rule) => rule.name),
    ).toEqual([]);
    expect(rules.schema._tag).toBe("Proved");
  }).pipe(Effect.provide(NodeServices.layer));

const decisions: ReadonlyArray<readonly [Decision.Any, string, boolean]> = [
  [Return, "Period/Return.decision.ts", false],
  [Forgiveness, "Period/Forgiveness.decision.ts", true],
];

describe("a book's counts never go below zero", () => {
  for (const [decision, file, slow] of decisions) {
    it.effect.skipIf(slow && process.env["PEAL_PROVE_SLOW"] !== "1")(
      `through ${decision.command.tag}`,
      () => proves(decision, file),
      proofLimit,
    );
  }
});
