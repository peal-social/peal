import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { adAccountProblems } from "./AdAccount.proof.ts";
import { proofTimeoutMs } from "./proof.ts";

describe("AdAccount formal SMT proofs (Prove)", () => {
  it.effect(
    "proves settling a change keeps the caps and the committed total",
    () =>
      Effect.gen(function* () {
        const problems = yield* adAccountProblems(["SettleAdAccountChange"]);

        expect(problems).toEqual([]);
      }),
    proofTimeoutMs,
  );
});
