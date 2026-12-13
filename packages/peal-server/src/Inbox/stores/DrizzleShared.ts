import { sql, type SQLWrapper } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { cursorOf, type PageEnd } from "peal-domain-inbox/Page";
import { sharedDrizzle } from "../../SharedDrizzle.ts";

export const dateOf = (at: DateTime.Utc) => DateTime.toDateUtc(at);
export const utcOf = (date: Date) => DateTime.makeUnsafe(date);
export const utcOrNull = (date: Date | null) => (date === null ? null : utcOf(date));
export const dateOrNull = (at: DateTime.Utc | null) => (at === null ? null : dateOf(at));

/** The rows after a page's end, newest first: `(time, id) < (end)`. */
export const afterPage = (time: SQLWrapper, id: SQLWrapper, after: Option.Option<PageEnd>) =>
  Option.match(after, {
    onNone: () => [],
    onSome: (end) => [
      sql`(${time}, ${id}) < (${DateTime.formatIso(DateTime.makeUnsafe(end.at))}::timestamptz, ${end.id})`,
    ],
  });

/** A page from `take + 1` rows: the first `take`, and a cursor when there is more. */
export const pageOf = <R>(
  rows: ReadonlyArray<R>,
  take: number,
  endOf: (row: R) => { at: DateTime.Utc; id: string },
) => {
  const entries = rows.slice(0, take);
  const last = entries.at(-1);
  return {
    entries,
    cursor: rows.length > take && last !== undefined ? cursorOf(endOf(last)) : null,
  };
};

/** Splits a batch into fixed-size chunks to keep multi-row SQL statements bounded. */
export const chunked = <A>(
  items: ReadonlyArray<A>,
  size = 200,
): ReadonlyArray<ReadonlyArray<A>> => {
  const out: Array<ReadonlyArray<A>> = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/** Deduplicates a batch by key (last write wins) so Postgres multi-row `ON CONFLICT DO UPDATE` never hits the same key twice. */
export const dedupLast = <A>(
  items: ReadonlyArray<A>,
  keyOf: (item: A) => string,
): ReadonlyArray<A> => {
  const map = new Map<string, A>();
  for (const item of items) map.set(keyOf(item), item);
  return [...map.values()];
};

/** One pool for the inbox's stores, in this Layer's scope; a failed query is a defect, as the ports have no error. */
export const pool = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Effect.gen(function* () {
    const { db, scope } = yield* sharedDrizzle(url);
    const run = <A, QE, QR>(query: Effect.Effect<A, QE, QR>) =>
      query.pipe(Scope.provide(scope), Effect.orDie);
    return { db, run };
  });

/** The `ThreadIndex` on `inbox.threads`, counting comments in `inbox.comments`. */
