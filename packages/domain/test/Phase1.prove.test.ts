import * as Prove from "@alchemy.run/domain/Prove";
import * as BunServices from "@effect/platform-bun/BunServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ApiKey } from "../src/access/ApiKey.aggregate.ts";
import { OAuthClient } from "../src/access/OAuthClient.aggregate.ts";
import { SocialAccount } from "../src/accounts/SocialAccount.aggregate.ts";
import { BillingAccount } from "../src/billing/BillingAccount.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("Phase 1 formal SMT proofs (Prove)", () => {
  it.effect(
    "proves ApiKey keeps non-empty scopes and revoked keys stay revoked",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(ApiKey, {
          source: at("src/access/ApiKey.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            ["ActiveKeyHasAtLeastOneScope", "RevokedKeyStaysRevoked"],
            ["RevokeApiKey"],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    proofTimeoutMs,
  );

  it.effect(
    "proves OAuthClient keeps non-empty scopes",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(OAuthClient, {
          source: at("src/access/OAuthClient.aggregate.ts"),
        });

        expect(holdsFor(report, ["ActiveConsentHasScopes"], ["RevokeOAuthConsent"])).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    proofTimeoutMs,
  );

  it.effect(
    "proves SocialAccount drops vaultRef on disconnect and keeps X analytics X-only",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(SocialAccount, {
          source: at("src/accounts/SocialAccount.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            ["DisconnectedHasNoVaultRef", "NonXAccountNeverOptsIntoXAnalytics"],
            [
              "RefreshSocialAccountToken",
              "MarkTokenExpiringSoon",
              "MarkNeedsReconnect",
              "DisconnectSocialAccount",
              "SetXAnalyticsOptIn",
            ],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    proofTimeoutMs,
  );

  it.effect(
    "proves BillingAccount keeps self-hosted unlimited, spend non-negative, and closed accounts closed",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(BillingAccount, {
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
              "RecordXPostUsage",
              "ResetBillingPeriod",
              "CloseBillingAccount",
            ],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    proofTimeoutMs,
  );
});
