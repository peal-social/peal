import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  ConnectLink,
  eachOnce,
  matchesConnectToken,
} from "../src/accounts/ConnectLink.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("ConnectLink formal SMT proofs (Prove)", () => {
  it.effect(
    "proves ConnectLink keeps uses <= maxUses and revoked links stay revoked",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(ConnectLink, {
          opaque: [eachOnce, matchesConnectToken],
          source: at("src/accounts/ConnectLink.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            ["UsesNeverExceedMaxUses", "RevokedLinkStaysRevoked"],
            ["CreateConnectLink", "RecordConnectLinkUse", "RevokeConnectLink"],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
