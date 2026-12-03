import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";

/**
 * One hold as the index finds it: the account, when it closed, and its email
 * address, opened and normalized, so an authority's request can name the
 * account by the address. A plain copy of a sealed value: the row goes with
 * its hold, which `DropHold` removes.
 */
export const HoldRow = Schema.Struct({
  userId: UserId,
  email: Schema.String,
  closedAt: Schema.DateTimeUtc,
});
export type HoldRow = typeof HoldRow.Type;

/** An email address as the index compares it. */
export const normalizedEmail = (email: string): string => email.trim().toLowerCase();

/** What finds a hold: an email address, or the account's id. */
export type HoldKey = { readonly email: string } | { readonly userId: string };

/**
 * The holds outside the model, by email address: the `HoldLedger`
 * projection writes it, and only the answer to an authority's request reads
 * it. Production keeps it in a Postgres schema of its own that nothing else
 * reads; stories, in memory.
 */
export class HoldIndex extends Context.Service<
  HoldIndex,
  {
    /** Keeps a hold's row, replacing one the index has for its account. */
    readonly put: (row: HoldRow) => Effect.Effect<void>;
    /** Deletes an account's row. */
    readonly remove: (userId: UserId) => Effect.Effect<void>;
    /** The holds an email address or an account's id names, oldest closing first. */
    readonly find: (key: HoldKey) => Effect.Effect<ReadonlyArray<HoldRow>>;
  }
>()("Peal/Legal/HoldIndex") {}

/** An index in memory, for stories and tests. */
export const memoryHoldIndex = () => {
  const rows = new Map<string, HoldRow>();
  return Layer.succeed(HoldIndex, {
    put: (row) =>
      Effect.sync(() => void rows.set(row.userId, { ...row, email: normalizedEmail(row.email) })),
    remove: (userId) => Effect.sync(() => void rows.delete(userId)),
    find: (key) =>
      Effect.sync(() =>
        [...rows.values()]
          .filter((row) =>
            "email" in key ? row.email === normalizedEmail(key.email) : row.userId === key.userId,
          )
          .sort((a, b) => DateTime.toEpochMillis(a.closedAt) - DateTime.toEpochMillis(b.closedAt)),
      ),
  });
};

/** A fresh index in memory each time it is built. */
export const MemoryHoldIndex = Layer.suspend(memoryHoldIndex);
