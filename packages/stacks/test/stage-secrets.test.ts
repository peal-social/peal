import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import * as Stripe from "@alchemy.run/stripe";
import { assert, describe, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { appStackProgram } from "../src/app.stack.ts";
import { makeTestHarness, STAGE_SECRETS } from "./support/harness.ts";

const compileStage = (env: Record<string, string>) =>
  Alchemy.Stack(
    "PealApp",
    {
      providers: Layer.mergeAll(Cloudflare.providers(), Docker.providers()).pipe(
        Layer.provideMerge(Stripe.providers()),
      ),
      state: Alchemy.inMemoryState(),
    },
    appStackProgram,
  ).pipe(Effect.provide(makeTestHarness("alice", env)), Effect.scoped, Effect.exit);

describe("PealApp stage secrets", () => {
  it.live("publishes a personal stage on a local Docker host only with its own secrets", () =>
    Effect.gen(function* () {
      const compiled = yield* compileStage(STAGE_SECRETS);
      assert.isTrue(Exit.isSuccess(compiled));

      if (Exit.isSuccess(compiled)) {
        assert.isTrue(Object.keys(compiled.value.resources).includes("PealTunnel"));
      }

      for (const name of [
        "BETTER_AUTH_SECRET",
        "PEAL_ENCRYPTION_KEY",
        "PEAL_POSTGRES_PASSWORD",
      ] as const) {
        const { [name]: _omitted, ...rest } = STAGE_SECRETS;
        const missing = yield* compileStage(rest);
        assert.isTrue(Exit.isFailure(missing), `${name} must be required`);
      }
    }),
  );

  it.live("rejects the values earlier versions generated for local stages", () =>
    Effect.gen(function* () {
      for (const published of [
        { BETTER_AUTH_SECRET: "local-alice-better-auth-secret-0123456789abcdef" },
        { PEAL_ENCRYPTION_KEY: "local-alice-encryption-key-0123456789abcdef" },
        { PEAL_POSTGRES_PASSWORD: "local-alice-postgres-password-0123456789" },
      ]) {
        const exit = yield* compileStage({ ...STAGE_SECRETS, ...published });
        assert.isTrue(Exit.isFailure(exit), `${Object.keys(published).join()} must be rejected`);
      }
    }),
  );
});
