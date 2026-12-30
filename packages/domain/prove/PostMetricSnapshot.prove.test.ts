import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { hasSamePostMetrics, PostMetricSnapshot } from "../src/analytics/Analytics.model.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("PostMetricSnapshot formal SMT proofs (Prove)", () => {
  it.effect(
    "proves PostMetricSnapshot commands preserve schema integrity",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(PostMetricSnapshot, {
          opaque: [hasSamePostMetrics],
          source: at("src/analytics/Analytics.model.ts"),
        });

        expect(
          holdsFor(
            report,
            [],
            ["RecordOrganicPostMetrics", "ForgetOrganicPostMetrics", "UnlistPurgedPostMetrics"],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
