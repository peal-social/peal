import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { WebhookEndpoint } from "../src/publishing/QueueAndWebhooks.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("WebhookEndpoint formal SMT proofs (Prove)", () => {
  it.effect(
    "proves WebhookEndpoint revoked state stays revoked",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(WebhookEndpoint, {
          source: at("src/publishing/QueueAndWebhooks.aggregate.ts"),
        });

        expect(
          holdsFor(
            report,
            ["RevokedWebhookStaysRevoked"],
            ["RegisterWebhookEndpoint", "RevokeWebhookEndpoint"],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
