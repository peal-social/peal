import * as Effect from "effect/Effect";
import { Secrets } from "peal-domain-webhooks/Secrets.external";
import { WebhookVault } from "./WebhookVault.ts";

/** The model's `Secrets`: forgetting an endpoint deletes its secrets and header values from the vault. */
export const SecretsLive = Secrets.toLayer(
  Effect.gen(function* () {
    const vault = yield* WebhookVault;

    return { discard: ({ endpointId }) => vault.discard(endpointId).pipe(Effect.as({})) };
  }),
);
