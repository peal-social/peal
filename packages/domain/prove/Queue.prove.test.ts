import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Queue } from "../src/publishing/QueueAndWebhooks.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("Queue formal SMT proofs (Prove)", () => {
  it.effect(
    "proves Queue commands preserve schema integrity",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(Queue, {
          source: at("src/publishing/QueueAndWebhooks.aggregate.ts"),
        });

        expect(holdsFor(report, [], ["ConfigureQueueSlots"])).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
