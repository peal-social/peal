import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { secretOrStandIn } from "../DeployStandIns.ts";

/** What the billing model's keys are wrapped under; without it they are stored as they are, which a deployed server must not do. */
const keyWrap = Layer.unwrap(
  Effect.gen(function* () {
    const root = yield* secretOrStandIn("PEAL_BILLING_ROOT_KEY");
    if (Option.isSome(root)) return Domain.RootKeyWrap(root.value);
    yield* Effect.logWarning(
      "PEAL_BILLING_ROOT_KEY is not set: the billing model's keys are stored unwrapped",
    );

    return Domain.NoKeyWrap;
  }),
).pipe(Layer.orDie);

/**
 * The billing model's own `Domain.Vault`, which seals what a form's sender
 * writes in a request to cancel or withdraw under the request's own key
 * (`contract-request.<requestId>`), shredded when its retention ends. Its
 * keys live on the model's own host (`Domain.HostKeyStore`: an entity of the
 * cluster, memory in process), each wrapped under `PEAL_BILLING_ROOT_KEY`,
 * 32 random bytes as text. Provided to the billing model alone: a model
 * seals with whatever `Domain.Vault` it finds.
 */
export const BillingVault = Domain.VaultLive.pipe(
  Layer.provide(Layer.merge(Domain.HostKeyStore, keyWrap)),
);
