import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { OAuthClient } from "../src/access/OAuthClient.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("OAuthClient formal SMT proofs (Prove)", () => {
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
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
