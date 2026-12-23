import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import * as Stripe from "@alchemy.run/stripe";
import { assert, describe, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { appStackProgram } from "../src/app.stack.ts";
import { makeTestHarness, STAGE_SECRETS } from "./support/harness.ts";

const decodePortalProps = Schema.decodeUnknownSync(
  Schema.Struct({
    features: Schema.Struct({
      subscriptionUpdate: Schema.Struct({ prorationBehavior: Schema.String }),
    }),
  }),
);

describe("Stripe plan-switch portals", () => {
  it.live("invoice the price difference as soon as a plan changes", () =>
    Effect.gen(function* () {
      const compiled = yield* Alchemy.Stack(
        "PealApp",
        {
          providers: Layer.mergeAll(Cloudflare.providers(), Docker.providers()).pipe(
            Layer.provideMerge(Stripe.providers()),
          ),
          state: Alchemy.inMemoryState(),
        },
        appStackProgram,
      ).pipe(Effect.provide(makeTestHarness("staging", STAGE_SECRETS)), Effect.scoped);

      const resources: Record<string, Alchemy.ResourceLike> = compiled.resources;
      for (const portal of [
        "PealSwitchToProPortal",
        "PealSwitchToAgencyPortal",
        "PealSwitchToScalePortal",
      ]) {
        const { features } = decodePortalProps(resources[portal]?.Props);
        assert.equal(features.subscriptionUpdate.prorationBehavior, "always_invoice", portal);
      }
    }),
  );
});
