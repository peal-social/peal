import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import { Holders } from "peal-domain-billing/Contract/Holders.external";
import { RequestMail } from "peal-domain-billing/Contract/RequestMail.external";
import { HoldersLive } from "./HoldersLive.ts";
import { MemoryContracts } from "./MemoryContracts.ts";
import { RequestLinksLive } from "./RequestLinks.ts";
import { RequestMailLive } from "./RequestMailLive.ts";
import { stripeContracts } from "./StripeContracts.ts";
import { stripeSettings } from "./StripeSettings.ts";

/**
 * The contract functions' provider as the settings say: Stripe's SDK with
 * `STRIPE_SECRET_KEY`, memory without one, where billing is off and no
 * request is ever taken.
 */
export const ContractsLive = Layer.unwrap(
  Effect.map(stripeSettings, (settings) =>
    Option.match(settings, { onNone: () => MemoryContracts, onSome: stripeContracts }),
  ),
).pipe(Layer.orDie);

/**
 * What billing's contract functions reach outside the model: the provider
 * (`Contracts`), who holds a contract (`Holders`, over sign-in's handle and
 * the access model's client), the acknowledgements (`RequestMail`, over the
 * mailer) and the signer of their links, which the routes use too. The
 * links are signed with `BETTER_AUTH_SECRET`, else `secret`.
 */
export const contractPorts = (secret: Redacted.Redacted<string>) => {
  const links = RequestLinksLive(secret);
  return Layer.mergeAll(
    ContractsLive,
    HoldersLive,
    RequestMailLive.pipe(Layer.provide(links)),
    links,
  );
};

/**
 * The contract functions' ports in memory, for a billing model hosted
 * alone (the tests): the provider in memory, no address holding a
 * contract, and acknowledgements that go nowhere.
 */
export const contractsInMemory = Layer.mergeAll(
  MemoryContracts,
  Holders.toLayer(Effect.succeed({ managedBy: () => Effect.succeed({ workspaceIds: [] }) })),
  RequestMail.toLayer(Effect.succeed({ acknowledge: () => Effect.succeed({}) })),
);
