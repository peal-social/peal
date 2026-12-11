import { BetterAuthStorageError, SecondaryStorage } from "@alchemy.run/better-auth";
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import { sharedDrizzle } from "../SharedDrizzle.ts";
import { storage } from "./StorageSchema.ts";

const failed = (cause: unknown) =>
  new BetterAuthStorageError({ message: "Sign-in's storage failed", cause });

const expiry = (ttlSeconds: number | undefined) =>
  ttlSeconds === undefined || ttlSeconds <= 0
    ? null
    : sql`now() + make_interval(secs => ${ttlSeconds})`;

/** Minimum interval between expired-row cleanup sweeps per process (ms). */
const purgeIntervalMs = 30_000;

/**
 * Better Auth's secondary storage on Postgres, in `auth.storage`: strongly
 * consistent, as its sessions and rate limits need, and shared by every
 * process of the server, so a limit holds across them. Each operation is
 * one statement: `getAndDelete` deletes and returns at once, and
 * `increment` starts an expired or absent counter at 1 with its window and
 * never extends a running one. The pool belongs to this Layer's scope.
 */
export const PostgresAuthStorage = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    SecondaryStorage,
    Effect.gen(function* () {
      const { db, scope } = yield* sharedDrizzle(url);
      const run = <A, QE, QR>(query: Effect.Effect<A, QE, QR>) =>
        query.pipe(Scope.provide(scope), Effect.mapError(failed));
      const live = or(isNull(storage.expiresAt), gt(storage.expiresAt, sql`now()`));
      let lastPurgedAtMs = 0;

      return SecondaryStorage.of({
        get: (key) =>
          run(
            db
              .select({ value: storage.value })
              .from(storage)
              .where(and(eq(storage.key, key), live)),
          ).pipe(Effect.map((rows) => rows[0]?.value ?? null)),
        set: (key, value, ttlSeconds) =>
          run(
            db
              .insert(storage)
              .values({ key, value, expiresAt: expiry(ttlSeconds) })
              .onConflictDoUpdate({
                target: storage.key,
                set: { value, expiresAt: expiry(ttlSeconds) },
              }),
          ).pipe(
            // Periodically trim expired keys without adding a second write transaction to every `set`.
            Effect.andThen(
              Clock.currentTimeMillis.pipe(
                Effect.flatMap((nowMs) => {
                  if (nowMs - lastPurgedAtMs < purgeIntervalMs) return Effect.void;
                  lastPurgedAtMs = nowMs;
                  return run(
                    db
                      .delete(storage)
                      .where(
                        sql`${storage.key} IN (SELECT ${storage.key} FROM ${storage} WHERE ${lt(storage.expiresAt, sql`now()`)} LIMIT 5000)`,
                      ),
                  ).pipe(Effect.asVoid);
                }),
              ),
            ),
            Effect.asVoid,
          ),
        delete: (key) => run(db.delete(storage).where(eq(storage.key, key))).pipe(Effect.asVoid),
        getAndDelete: (key) =>
          run(
            db
              .delete(storage)
              .where(eq(storage.key, key))
              .returning({ value: storage.value, live: sql<boolean>`${live}` }),
          ).pipe(Effect.map((rows) => (rows[0]?.live === true ? rows[0].value : null))),
        increment: (key, ttlSeconds) =>
          run(
            db
              .insert(storage)
              .values({ key, value: "1", expiresAt: expiry(ttlSeconds) })
              .onConflictDoUpdate({
                target: storage.key,
                set: {
                  value: sql`CASE WHEN ${storage.expiresAt} IS NOT NULL AND ${storage.expiresAt} <= now() THEN '1' ELSE ((${storage.value})::bigint + 1)::text END`,
                  expiresAt: sql`CASE WHEN ${storage.expiresAt} IS NOT NULL AND ${storage.expiresAt} <= now() THEN excluded.expires_at ELSE ${storage.expiresAt} END`,
                },
              })
              .returning({ value: storage.value }),
          ).pipe(Effect.map((rows) => Number(rows[0]?.value ?? "1"))),
      });
    }),
  );

interface Entry {
  readonly value: string;
  readonly expiresAt: number | null;
}

/**
 * Better Auth's secondary storage in this process's memory: tests and
 * `bun run dev`. Each Layer built has its own.
 */
export const MemoryAuthStorage = Layer.effect(
  SecondaryStorage,
  Effect.gen(function* () {
    const entries = yield* Ref.make(new Map<string, Entry>());
    const now = () => DateTime.toEpochMillis(DateTime.nowUnsafe());
    const alive = (entry: Entry | undefined) =>
      entry !== undefined && (entry.expiresAt === null || entry.expiresAt > now())
        ? entry
        : undefined;
    const until = (ttlSeconds: number | undefined) =>
      ttlSeconds === undefined || ttlSeconds <= 0 ? null : now() + ttlSeconds * 1000;
    const change = <A>(f: (map: Map<string, Entry>) => A) =>
      Ref.modify(entries, (map) => {
        const next = new Map(map);
        return [f(next), next] as const;
      });

    return SecondaryStorage.of({
      get: (key) => Effect.map(Ref.get(entries), (map) => alive(map.get(key))?.value ?? null),
      set: (key, value, ttlSeconds) =>
        change((map) => void map.set(key, { value, expiresAt: until(ttlSeconds) })),
      delete: (key) => change((map) => void map.delete(key)),
      getAndDelete: (key) =>
        change((map) => {
          const entry = alive(map.get(key));
          map.delete(key);
          return entry?.value ?? null;
        }),
      increment: (key, ttlSeconds) =>
        change((map) => {
          const entry = alive(map.get(key));
          const count = entry === undefined ? 1 : Number(entry.value) + 1;
          map.set(key, { value: String(count), expiresAt: entry?.expiresAt ?? until(ttlSeconds) });
          return count;
        }),
    });
  }),
);
