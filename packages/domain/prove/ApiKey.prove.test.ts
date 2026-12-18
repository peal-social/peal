import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ApiKey } from "../src/access/ApiKey.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("ApiKey formal SMT proofs (Prove)", () => {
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
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
