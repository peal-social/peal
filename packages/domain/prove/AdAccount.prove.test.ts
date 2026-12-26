import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { adAccountProblems, otherAdAccountCommands } from "./AdAccount.proof.ts";
import { proofTimeoutMs } from "./proof.ts";

describe("AdAccount formal SMT proofs (Prove)", () => {
  it.effect(
    "proves AdAccount keeps daily cap <= monthly ceiling and drops vault & caps on disconnect",
    () =>
      Effect.gen(function* () {
        expect(otherAdAccountCommands).toEqual(
          expect.arrayContaining([
            "ConnectAdAccount",
            "ConfigureAdAccountWrites",
            "ReleaseAdAccountCommittedSpend",
            "DisconnectAdAccount",
            "AuthorizeAdAccountWrite",
            "AdoptAdAccountChangeLimits",
            "RecordAdAccountCleanup",
          ]),
        );
        const problems = yield* adAccountProblems(otherAdAccountCommands);

        expect(problems).toEqual([]);
      }),
    proofTimeoutMs,
  );
});
