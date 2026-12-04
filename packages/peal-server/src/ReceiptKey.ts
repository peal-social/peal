import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { secretOrStandIn } from "./DeployStandIns.ts";
import { isLoopback, publicUrlConfig } from "./PublicUrl.ts";

/**
 * `PEAL_RECEIPT_KEY`: HMAC-SHA256 secret used by `Domain.SecretReceiptKey` to
 * sign command receipts and verify signed `atLeast` receipts on refused reads
 * (see Alchemy's "Views as security boundaries"). Unset, a server answering on
 * loopback (`localhost`) uses a synthetic development key; a public server
 * refuses to start without a secret of its own. The App stack generates one
 * once in its encrypted state (`Docker/StageSecrets.ts`).
 */
export const receiptKeyOf = Effect.gen(function* () {
  const key = yield* secretOrStandIn("PEAL_RECEIPT_KEY");
  if (Option.isSome(key)) return key.value;
  const publicUrl = yield* publicUrlConfig;
  if (isLoopback(publicUrl)) return Redacted.make("synthetic-receipt-key-for-development");
  return yield* Effect.die(
    new Error(
      `PEAL_RECEIPT_KEY is not set, and PUBLIC_URL (${publicUrl}) is not this machine's: set a key of your own.`,
    ),
  );
});

/** Signs and checks Domain command receipts from `PEAL_RECEIPT_KEY`. */
export const ReceiptKeyLive = Domain.SecretReceiptKey(receiptKeyOf);

/** Synthetic receipt key for in-memory runs and unit tests. */
export const ReceiptKeyInMemory = Domain.SecretReceiptKey(
  Redacted.make("synthetic-receipt-key-for-development"),
);
