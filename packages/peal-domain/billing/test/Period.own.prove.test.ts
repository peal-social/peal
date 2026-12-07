import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Period } from "../src/Period/Period.aggregate.ts";
import { holdsFor, proofLimit } from "./proof.ts";

// The book's counts and charge on Period's own commands, proved by the solver
// for every state and input the schemas allow. Return and Forgiveness decisions
// are proved in their own files (`Period.return.prove.test.ts` and
// `Period.forgiveness.prove.test.ts`) so each proof runs once in parallel shards.

const at = (file: string) => new URL(`../src/${file}`, import.meta.url);
const own = ["SettleReport", "ClosePeriod", "ExpirePeriod"];

describe("a book's counts never go below zero", () => {
  it.effect(
    "through Period's own commands",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(Period, {
          source: at("Period/Period.aggregate.ts"),
        });
        expect(holdsFor(report, ["CountsNeverBelowZero", "NeverBelowZero"], own)).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofLimit,
  );
});
