import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import type { HoldIndex } from "peal-domain-legal/Hold/HoldIndex";
import { MemoryHoldIndex } from "peal-domain-legal/Hold/HoldIndex";
import type { Journal } from "peal-domain-legal/Journal/Journal";
import { MemoryJournal } from "peal-domain-legal/Journal/Journal";
import type { RequestIndex } from "peal-domain-legal/Request/RequestIndex";
import { MemoryRequestIndex } from "peal-domain-legal/Request/RequestIndex";
import { DrizzleHoldIndex, DrizzleJournal, DrizzleRequestIndex } from "./DrizzleStores.ts";
import { DrizzleLegalVault, type LegalVault, MemoryLegalVault } from "./LegalVault.ts";

/**
 * The legal model's stores: the connection journal (which the server's
 * journal writer also writes), the holds by email address, the records of
 * the answers, and the model's own Vault.
 */
export type LegalStores = Journal | HoldIndex | RequestIndex | LegalVault;

/** Every legal store in memory, fresh each time it is built. */
export const LegalMemoryStores: Layer.Layer<LegalStores> = Layer.mergeAll(
  MemoryJournal,
  MemoryHoldIndex,
  MemoryRequestIndex,
  MemoryLegalVault,
);

/**
 * Every legal store on Postgres, in the `legal` schema, with no foreign key
 * to anything: a person's erasure never cascades into it. Built after the
 * migrations as the server's other Drizzle stores are (`DrizzleStores`).
 */
export const LegalDrizzleStores = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.mergeAll(
    DrizzleJournal(url),
    DrizzleHoldIndex(url),
    DrizzleRequestIndex(url),
    DrizzleLegalVault(url),
  );
