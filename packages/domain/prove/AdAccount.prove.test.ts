import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { AdAccount } from "../src/ads/AdAccount.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("AdAccount formal SMT proofs (Prove)", () => {
  it.effect(
    "proves AdAccount keeps daily cap <= monthly ceiling and drops vault & caps on disconnect",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(AdAccount, {
          source: at("src/ads/AdAccount.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            [
              "CommittedSpendCoversTrackedTargets",
              "DailyCapNeverExceedsMonthlyCeiling",
              "DisconnectedAccountDropsVaultAndCaps",
            ],
            [
              "ConnectAdAccount",
              "ConfigureAdAccountWrites",
              "SyncAdAccountMonthSpend",
              "ReleaseAdAccountCommittedSpend",
              "DisconnectAdAccount",
            ],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
