import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SocialAccount } from "../src/accounts/SocialAccount.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("SocialAccount formal SMT proofs (Prove)", () => {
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
              "RefreshSocialAccountProfile",
              "RefreshSocialAccountToken",
              "MarkTokenExpiringSoon",
              "MarkNeedsReconnect",
              "DisconnectSocialAccount",
              "PauseSocialAccount",
              "ResumeSocialAccount",
              "SetXAnalyticsOptIn",
            ],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
