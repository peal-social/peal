import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { randomUuid } from "../RandomIds.ts";
import { sharedDrizzle } from "../SharedDrizzle.ts";
import { type IdempotencyClaim, IdempotencyKeys } from "./Idempotency.ts";
import { idempotencyKeys } from "./schema.ts";

/** The statuses of a request still running: `pending_shared` is what records from before answers were kept may hold. */
const running = ["pending", "pending_shared"];

/**
 * Postgres-backed {@link IdempotencyKeys} (`api.idempotency_keys`): a
 * claim is one conditional upsert on `scope_key`, which takes the slot only
 * when it is free or expired, so concurrent requests across processes get
 * one winner; every write that names a claim's token acts on that claim
 * only, so a request whose lease lapsed never overwrites the one that took
 * the slot after it. What expired is deleted by `purge`, which also removes
 * each answer past its own time.
 */
export const DrizzleIdempotencyKeys = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    IdempotencyKeys,
    Effect.gen(function* () {
      const { db, scope } = yield* sharedDrizzle(url);
      const run = <A, E2, R2>(query: Effect.Effect<A, E2, R2>) =>
        query.pipe(Scope.provide(scope), Effect.orDie);

      const claimOnce = (input: {
        readonly scopeKey: string;
        readonly requestHash: string;
        readonly workspaceId: string;
        readonly now: Date;
        readonly pendingUntil: Date;
      }): Effect.Effect<IdempotencyClaim | undefined> =>
        Effect.gen(function* () {
          const token = yield* randomUuid;
          const inserted = yield* run(
            db
              .insert(idempotencyKeys)
              .values({
                scopeKey: input.scopeKey,
                requestHash: input.requestHash,
                status: "pending",
                claimToken: token,
                expiresAt: input.pendingUntil,
                workspaceId: input.workspaceId,
                answer: null,
                answerExpiresAt: null,
              })
              .onConflictDoUpdate({
                target: idempotencyKeys.scopeKey,
                set: {
                  requestHash: sql`excluded.request_hash`,
                  status: "pending",
                  claimToken: sql`excluded.claim_token`,
                  expiresAt: sql`excluded.expires_at`,
                  workspaceId: sql`excluded.workspace_id`,
                  answer: null,
                  answerExpiresAt: null,
                },
                setWhere: lte(idempotencyKeys.expiresAt, input.now),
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
                answer: idempotencyKeys.answer,
                answerExpiresAt: idempotencyKeys.answerExpiresAt,
              })
              .from(idempotencyKeys)
              .where(eq(idempotencyKeys.scopeKey, input.scopeKey))
              .limit(1),
          );

          const row = existing[0];
          // Gone or expired between the two statements: claim again.
          if (row === undefined || row.expiresAt.getTime() <= input.now.getTime()) {
            return undefined;
          }
          if (row.requestHash !== input.requestHash) return { _tag: "Conflict" } as const;
          if (row.status !== "completed") return { _tag: "InFlight" } as const;
          const answerLive =
            row.answerExpiresAt !== null && row.answerExpiresAt.getTime() > input.now.getTime();
          return {
            _tag: "Completed",
            answer: answerLive ? (row.answer ?? undefined) : undefined,
          } as const;
        });

      return IdempotencyKeys.of({
        claim: (input) =>
          Effect.gen(function* () {
            for (let attempt = 0; attempt < 5; attempt += 1) {
              const result = yield* claimOnce(input);
              if (result !== undefined) return result;
            }

            // Five races lost in a row: answered as a request still running, which the caller sends again.
            return { _tag: "InFlight" } as const;
          }),
        renew: (scopeKey, token, pendingUntil) =>
          run(
            db
              .update(idempotencyKeys)
              .set({ expiresAt: pendingUntil })
              .where(
                and(
                  eq(idempotencyKeys.scopeKey, scopeKey),
                  eq(idempotencyKeys.claimToken, token),
                  inArray(idempotencyKeys.status, running),
                ),
              ),
          ).pipe(Effect.asVoid),
        complete: (scopeKey, token, completedUntil, answer, answerUntil) =>
          run(
            db
              .update(idempotencyKeys)
              .set({
                status: "completed",
                expiresAt: completedUntil,
                answer: answer ?? null,
                answerExpiresAt: answer === undefined ? null : answerUntil,
              })
              .where(
                and(
                  eq(idempotencyKeys.scopeKey, scopeKey),
                  eq(idempotencyKeys.claimToken, token),
                  inArray(idempotencyKeys.status, running),
                ),
              ),
          ).pipe(Effect.asVoid),
        release: (scopeKey, token) =>
          run(
            db
              .delete(idempotencyKeys)
              .where(
                and(
                  eq(idempotencyKeys.scopeKey, scopeKey),
                  eq(idempotencyKeys.claimToken, token),
                  inArray(idempotencyKeys.status, running),
                ),
              ),
          ).pipe(Effect.asVoid),
        purge: (now) =>
          Effect.gen(function* () {
            yield* run(
              db
                .update(idempotencyKeys)
                .set({ answer: null, answerExpiresAt: null })
                .where(lte(idempotencyKeys.answerExpiresAt, now)),
            );
            // Records from before they named their workspace cannot go with it: they go now.
            const removed = yield* run(
              db
                .delete(idempotencyKeys)
                .where(or(lte(idempotencyKeys.expiresAt, now), isNull(idempotencyKeys.workspaceId)))
                .returning({ scopeKey: idempotencyKeys.scopeKey }),
            );

            return removed.length;
          }),
        removeWorkspace: (workspaceId) =>
          run(db.delete(idempotencyKeys).where(eq(idempotencyKeys.workspaceId, workspaceId))).pipe(
            Effect.asVoid,
          ),
      });
    }),
  );
