import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { MediaAsset } from "../src/publishing/MediaAsset.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("MediaAsset formal SMT proofs (Prove)", () => {
  it.effect(
    "proves MediaAsset deleted state stays deleted",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(MediaAsset, {
          source: at("src/publishing/MediaAsset.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            ["DeletedMediaStaysDeleted", "ReadyMediaNeverFails"],
            ["ReserveMediaUpload", "MarkMediaReady", "MarkMediaFailed", "DeleteMediaAsset"],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
