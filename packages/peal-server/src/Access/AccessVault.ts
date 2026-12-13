import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { secretOrStandIn } from "../DeployStandIns.ts";

/** What the access model's keys are wrapped under; without it they are stored as they are, which a deployed server must not do. */
const keyWrap = Layer.unwrap(
  Effect.gen(function* () {
    const root = yield* secretOrStandIn("PEAL_ACCESS_ROOT_KEY");
    if (Option.isSome(root)) return Domain.RootKeyWrap(root.value);
    yield* Effect.logWarning(
      "PEAL_ACCESS_ROOT_KEY is not set: the access model's keys are stored unwrapped",
    );

    return Domain.NoKeyWrap;
  }),
).pipe(Layer.orDie);

/**
 * The access model's own `Domain.Vault`, which seals the address each
 * invitation goes to under the invitation's own key
 * (`invitation.<invitationId>`), shredded when the invitation ends. Its
 * keys live on the model's own host (`Domain.HostKeyStore`: an entity of
 * the cluster, memory in process), each wrapped under
 * `PEAL_ACCESS_ROOT_KEY`, 32 random bytes as text. Provided to the access
 * model and its `Addressing` alone: a model seals with whatever
 * `Domain.Vault` it finds.
 */
export const AccessVault = Domain.VaultLive.pipe(
  Layer.provide(Layer.merge(Domain.HostKeyStore, keyWrap)),
);
