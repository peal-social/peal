import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Disconnection } from "../src/AdAccount/Disconnection.decision.ts";
import { Ceiling } from "../src/Ceiling/Ceiling.aggregate.ts";
import { Revocation } from "../src/Ceiling/Revocation.decision.ts";
import { holdsFor, proofLimit } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);
const rules = ["OneCommitmentPerBoost", "NothingIsAddedPastTheCeiling", "CommitmentsOnlyGoDown"];

describe("the ceiling's rules are proved (Revocation & Disconnection)", () => {
  for (const [decision, file] of [
    [Revocation, "src/Ceiling/Revocation.decision.ts"],
    [Disconnection, "src/AdAccount/Disconnection.decision.ts"],
  ] as const) {
    it.effect(
      `on the ceiling itself, through ${decision.command.tag}`,
      () =>
        Effect.gen(function* () {
          const report = yield* Prove.report(Ceiling, {
            source: at("src/Ceiling/Ceiling.aggregate.ts"),
            decisions: [{ decision, source: at(file) }],
          });
          expect(holdsFor(report, rules, ["AdjustCommitment", decision.command.tag])).toEqual([]);
        }).pipe(Effect.provide(NodeServices.layer)),
      proofLimit,
    );
  }
});
