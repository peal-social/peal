import * as Output from "alchemy/Output";
import { CurrentRuntimeContext } from "alchemy/RuntimeContext";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Settings, serverEnvironment, localSecrets, requiredServerSecrets } from "./Settings.ts";
import { Stack } from "alchemy/Stack";

/**
 * Settings the server reads that a stage may give through the operator's
 * environment, beside the typed record's: bound onto the runners when set.
 */
const optionalSettings = [
  "BETTER_AUTH_SECRET",
  "RESEND_API_KEY",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "PEAL_POSTHOG_KEY",
  "PEAL_POSTHOG_PROJECT_ID",
  "PEAL_POSTHOG_PERSONAL_API_KEY",
  // What the legal model's keys are wrapped under, on whichever process
  // holds them.
  "PEAL_LEGAL_ROOT_KEY",
  // A server's media bucket, from the operator's environment (the
  // Environment stack's bucket and key); a developer's stage has its own
  // store in the typed record.
  "PEAL_S3_ENDPOINT",
  "PEAL_S3_PUBLIC_ENDPOINT",
  "PEAL_S3_BUCKET",
  "PEAL_S3_REGION",
  "PEAL_S3_ACCESS_KEY_ID",
  "PEAL_S3_SECRET_ACCESS_KEY",
  "PEAL_S3_KEY_PREFIX",
] as const;

/**
 * The server's settings on the runners, as the Api has them. A runner gets
 * only what its pool binds: the `Config` its hosted classes read while they
 * are constructed at deploy. The models' own settings (`MAIL_FROM`,
 * `PEAL_TOKEN_KEYS`, the store's, …) are read later, when a runner builds
 * them, so nothing would bind them. Provided to the pool, as
 * `RunnerTelemetry` is, this binds each one the stage has onto the hosted
 * entity, read from the deploy's own sources (`StageSettings`, then `.env`
 * and the operator's environment), so the Api and every runner read the
 * same values (one `PEAL_TOKEN_KEYS`, one `PEAL_VISITOR_SALT`).
 */
export const RunnerSettings: Layer.Layer<never> = Layer.effectDiscard(
  Effect.gen(function* () {
    if (globalThis.__ALCHEMY_RUNTIME__) return;
    const context = yield* CurrentRuntimeContext;
    if (context === undefined) return;
    const stack = yield* Effect.serviceOption(Stack);
    if (Option.isNone(stack)) return;
    const settings = yield* Settings.pipe(Effect.provideService(Stack, stack.value));
    const names = [
      ...Object.keys(serverEnvironment(settings)),
      ...Object.keys(localSecrets(stack.value.stage)),
      ...requiredServerSecrets,
      ...optionalSettings,
    ];
    for (const name of new Set(names)) {
      const value = yield* Config.option(Config.Redacted(name)).pipe(Effect.orDie);
      if (Option.isSome(value)) yield* context.set(name, Output.asOutput(value.value as never));
    }
  }),
);
