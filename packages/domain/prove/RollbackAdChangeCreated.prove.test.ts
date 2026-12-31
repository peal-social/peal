import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { proofTimeoutMs } from "./proof.ts";
import { rollbackProblems } from "./RollbackAdChangeDecision.proof.ts";

describe("RollbackAdChangeDecision formal SMT proofs (Prove)", () => {
  it.effect(
    "proves rolling back a created campaign keeps the caps and the human approver",
    () =>
      Effect.gen(function* () {
        const problems = yield* rollbackProblems("Created");

        expect(problems).toEqual([]);
      }),
    proofTimeoutMs,
  );
});
