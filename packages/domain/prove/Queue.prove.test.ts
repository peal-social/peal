import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  applyQueueSlotChange,
  hasSameSlots,
  Queue,
} from "../src/publishing/QueueAndWebhooks.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("Queue formal SMT proofs (Prove)", () => {
  it.effect(
    "proves Queue commands preserve schema integrity",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(Queue, {
          // Prove doesn't compare lists, so it checks both answers of `hasSameSlots`.
          opaque: [applyQueueSlotChange, hasSameSlots],
          source: at("src/publishing/QueueAndWebhooks.aggregate.ts"),
        });

        expect(holdsFor(report, [], ["ConfigureQueueSlots", "ChangeQueueSlots"])).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
