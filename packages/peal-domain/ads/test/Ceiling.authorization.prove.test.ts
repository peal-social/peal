import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Authorization } from "../src/Ceiling/Authorization.decision.ts";
import { Ceiling } from "../src/Ceiling/Ceiling.aggregate.ts";
import { spends } from "../src/Mode.ts";
import { holdsFor, proofLimit } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);
const rules = ["OneCommitmentPerBoost", "NothingIsAddedPastTheCeiling", "CommitmentsOnlyGoDown"];

describe("the ceiling's rules are proved (Authorization)", () => {
  it.effect(
    `on the ceiling itself, through ${Authorization.command.tag}`,
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(Ceiling, {
          source: at("src/Ceiling/Ceiling.aggregate.ts"),
          decisions: [
            { decision: Authorization, source: at("src/Ceiling/Authorization.decision.ts") },
          ],
          // `spends` is a pure boolean operator-mode predicate; abstracting it
          // keeps symbolic path exploration O(1) across networks while still
          // proving every Ceiling invariant for both true and false outcomes.
          opaque: [spends],
        });
        expect(holdsFor(report, rules, ["AdjustCommitment", Authorization.command.tag])).toEqual(
          [],
        );
      }).pipe(Effect.provide(NodeServices.layer)),
    proofLimit,
  );
});
