import { randomUUID } from "node:crypto";
import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { and, eq, inArray, lte, or, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { IdempotencyKeys, type IdempotencyClaim } from "./Idempotency.ts";
import { idempotencyKeys } from "./schema.ts";

/**
 * Postgres-backed {@link IdempotencyKeys} (`api.idempotency_keys`): atomic
 * conditional upsert on `scope_key` so concurrent requests across processes
 * serialize cleanly, never overwrite a live claim with a different payload
 * fingerprint, and clean up expired records opportunistically.
 */
export const DrizzleIdempotencyKeys = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    IdempotencyKeys,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const scope = yield* Effect.scope;
      const run = <A, E2, R2>(query: Effect.Effect<A, E2, R2>) =>
        query.pipe(Scope.provide(scope), Effect.orDie);

      const claimOnce = (
        scopeKey: string,
        requestHash: string,
        now: Date,
        pendingUntil: Date,
      ): Effect.Effect<IdempotencyClaim | undefined> =>
        Effect.gen(function* () {
          const token = randomUUID();
          const inserted = yield* run(
            db
              .insert(idempotencyKeys)
              .values({
                scopeKey,
                requestHash,
                status: "pending",
                claimToken: token,
                expiresAt: pendingUntil,
              })
              .onConflictDoUpdate({
                target: idempotencyKeys.scopeKey,
                set: {
                  requestHash: sql`excluded.request_hash`,
                  status: "pending",
                  claimToken: sql`excluded.claim_token`,
                  expiresAt: sql`excluded.expires_at`,
                },
                setWhere: lte(idempotencyKeys.expiresAt, now),
              })
              .returning({ claimToken: idempotencyKeys.claimToken }),
          );
          if (inserted[0]?.claimToken === token) {
            return { _tag: "Claimed", token } as const;
          }
          const existing = yield* run(
            db
              .select({
                requestHash: idempotencyKeys.requestHash,
                status: idempotencyKeys.status,
                expiresAt: idempotencyKeys.expiresAt,
              })
              .from(idempotencyKeys)
              .where(eq(idempotencyKeys.scopeKey, scopeKey))
              .limit(1),
          );
          const row = existing[0];
          if (row === undefined || row.expiresAt.getTime() <= now.getTime()) {
            return undefined;
          }
          if (row.requestHash !== requestHash) {
            return { _tag: "Conflict" } as const;
          }
          if (row.status === "completed") {
            return { _tag: "Matched", pending: false } as const;
          }
          const promoted = yield* run(
            db
              .update(idempotencyKeys)
              .set({
                status: "pending_shared",
                ...(row.expiresAt.getTime() < pendingUntil.getTime()
                  ? { expiresAt: pendingUntil }
                  : {}),
              })
              .where(
                and(
                  eq(idempotencyKeys.scopeKey, scopeKey),
                  eq(idempotencyKeys.requestHash, requestHash),
                  inArray(idempotencyKeys.status, ["pending", "pending_shared"]),
                ),
              )
              .returning({ status: idempotencyKeys.status }),
          );
          if (promoted.length === 0) {
            return undefined;
          }
          return { _tag: "Matched", pending: true } as const;
        });

      return IdempotencyKeys.of({
        claim: (scopeKey, requestHash, now, pendingUntil) =>
          Effect.gen(function* () {
            for (let attempt = 0; attempt < 5; attempt += 1) {
              const result = yield* claimOnce(scopeKey, requestHash, now, pendingUntil);
              if (result !== undefined) return result;
            }
            return { _tag: "Conflict" } as const;
          }),
        complete: (scopeKey, token, completedUntil) =>
          run(
            db
              .update(idempotencyKeys)
              .set({ status: "completed", expiresAt: completedUntil })
              .where(
                and(eq(idempotencyKeys.scopeKey, scopeKey), eq(idempotencyKeys.claimToken, token)),
              ),
          ).pipe(Effect.asVoid),
        markCompleted: (scopeKey, requestHash, now, completedUntil) =>
          run(
            db
              .insert(idempotencyKeys)
              .values({
                scopeKey,
                requestHash,
                status: "completed",
                claimToken: randomUUID(),
                expiresAt: completedUntil,
              })
              .onConflictDoUpdate({
                target: idempotencyKeys.scopeKey,
                set: {
                  requestHash: sql`excluded.request_hash`,
                  status: "completed",
                  expiresAt: sql`GREATEST(${idempotencyKeys.expiresAt}, excluded.expires_at)`,
                },
                setWhere: or(
                  lte(idempotencyKeys.expiresAt, now),
                  eq(idempotencyKeys.requestHash, requestHash),
                ),
              }),
          ).pipe(Effect.asVoid),
        release: (scopeKey, token) =>
          run(
            db
              .delete(idempotencyKeys)
              .where(
                and(
                  eq(idempotencyKeys.scopeKey, scopeKey),
                  eq(idempotencyKeys.claimToken, token),
                  eq(idempotencyKeys.status, "pending"),
                ),
              ),
          ).pipe(Effect.asVoid),
      });
    }),
  );
