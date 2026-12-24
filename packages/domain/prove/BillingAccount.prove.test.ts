import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  BillingAccount,
  hasUsageMonthAdvanced,
  utcYearMonth,
} from "../src/billing/BillingAccount.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("BillingAccount formal SMT proofs (Prove)", () => {
  it.effect(
    "proves BillingAccount keeps self-hosted unlimited, spend non-negative, and closed accounts closed",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(BillingAccount, {
          opaque: [hasUsageMonthAdvanced, utcYearMonth],
          source: at("src/billing/BillingAccount.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            [
              "SelfHostedIsAlwaysSelfHostedTier",
              "XMonthSpendNeverNegative",
              "ClosedAccountStaysClosed",
            ],
            [
              "InitializeBilling",
              "ChangePlanTier",
              "CancelSubscription",
              "RemovePaymentMethod",
              "ConfigureXGuardrail",
              "SetByoXAppConfigured",
              "RecordXPostUsage",
              "ReleaseXPostUsage",
              "ResetBillingPeriod",
              "CloseBillingAccount",
            ],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
