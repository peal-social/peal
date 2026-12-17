import * as Prove from "@alchemy.run/domain/Prove";
import * as BunServices from "@effect/platform-bun/BunServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ApiKey } from "../src/access/ApiKey.aggregate.ts";
import { OAuthClient } from "../src/access/OAuthClient.aggregate.ts";
import { ConnectLink } from "../src/accounts/ConnectLink.aggregate.ts";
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
            ["IssueApiKey", "RevokeApiKey"],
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

        expect(
          holdsFor(
            report,
            ["ActiveConsentHasScopes", "RevokedConsentStaysRevoked"],
            ["GrantOAuthConsent", "RevokeOAuthConsent"],
          ),
        ).toEqual([]);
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

        // Note: `ConnectSocialAccount` takes 8 platforms × 6 loginKinds against 192 state combinations
        // (>4096 paths, exceeding Prove's MAX_PATHS=4096) and is exhaustively covered in Accounts.story.test.ts.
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
    "proves ConnectLink keeps uses <= maxUses and revoked links stay revoked",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(ConnectLink, {
          source: at("src/accounts/ConnectLink.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            ["UsesNeverExceedMaxUses", "RevokedLinkStaysRevoked"],
            ["CreateConnectLink", "RevokeConnectLink"],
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
