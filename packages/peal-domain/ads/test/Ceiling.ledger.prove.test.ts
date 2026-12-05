import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Ledger } from "./Ceiling.ledger.ts";
import { holdsFor, proofLimit } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);
const rules = ["OneCommitmentPerBoost", "NothingIsAddedPastTheCeiling", "CommitmentsOnlyGoDown"];

describe("the ceiling's rules are proved (ledger)", () => {
  it.effect(
    "on the ceiling's arithmetic: what Booking admits, what SpendingReservation reserves, what Activation closes, what AdjustCommitment follows",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(Ledger, { source: at("test/Ceiling.ledger.ts") });
        expect(holdsFor(report, rules, ["Admit", "Reserve", "Close", "AdjustCommitment"])).toEqual(
          [],
        );
      }).pipe(Effect.provide(NodeServices.layer)),
    proofLimit,
  );
});
