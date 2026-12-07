import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { secretOrStandIn } from "./DeployStandIns.ts";
import { isLoopback, publicUrlConfig } from "./PublicUrl.ts";

/**
 * Reads secret `name` (or its deploy stand-in). When unset, returns
 * `developmentKey` on loopback (`PUBLIC_URL` on localhost) and dies on any
 * public host so a deployed server never runs with a public key.
 */
export const secretOrLoopbackDefault = (name: string, developmentKey: string) =>
  Effect.gen(function* () {
    const key = yield* secretOrStandIn(name);
    if (Option.isSome(key)) return key.value;
    const publicUrl = yield* publicUrlConfig;
    if (isLoopback(publicUrl)) return Redacted.make(developmentKey);
    return yield* Effect.die(
      new Error(
        `${name} is not set, and PUBLIC_URL (${publicUrl}) is not this machine's: set a key of your own.`,
      ),
    );
  });

/**
 * `PEAL_RECEIPT_KEY`: HMAC-SHA256 secret used by `Domain.SecretReceiptKey` to
 * sign command receipts and verify signed `atLeast` receipts on refused reads
 * (see Alchemy's "Views as security boundaries"). Unset, a server answering on
 * loopback (`localhost`) uses a synthetic development key; a public server
 * refuses to start without a secret of its own. The App stack generates one
 * once in its encrypted state (`Docker/StageSecrets.ts`).
 */
const receiptKeyOf = secretOrLoopbackDefault(
  "PEAL_RECEIPT_KEY",
  "synthetic-receipt-key-for-development",
);

/** Signs and checks Domain command receipts from `PEAL_RECEIPT_KEY`. */
export const ReceiptKeyLive = Domain.SecretReceiptKey(receiptKeyOf);

/** Synthetic receipt key for in-memory runs and unit tests. */
export const ReceiptKeyInMemory = Domain.SecretReceiptKey(
  Redacted.make("synthetic-receipt-key-for-development"),
);
