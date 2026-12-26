import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { adAccountProblems } from "./AdAccount.proof.ts";
import { proofTimeoutMs } from "./proof.ts";

describe("AdAccount formal SMT proofs (Prove)", () => {
  it.effect(
    "proves reading the month spend keeps the caps and the committed total",
    () =>
      Effect.gen(function* () {
        const problems = yield* adAccountProblems(["SyncAdAccountMonthSpend"]);

        expect(problems).toEqual([]);
      }),
    proofTimeoutMs,
  );
});
