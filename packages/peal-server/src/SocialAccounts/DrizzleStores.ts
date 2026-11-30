import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { AccountIndex as SocialAccountIndex, Held } from "peal-domain-social-accounts/Account/AccountIndex";
import { Platform } from "peal-domain-social-accounts/Platform";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { TokenRows, type TokenSource } from "./TokenRows.ts";
import { accounts, tokens } from "./schema.ts";

/** Runs each query in the Layer's scope, which owns the pool; a failed query is a defect. */
const runner = Effect.gen(function* () {
  const scope = yield* Effect.scope;
  return <A, E, R>(query: Effect.Effect<A, E, R>) => query.pipe(Scope.provide(scope), Effect.orDie);
});

/** The SocialAccountIndex on Postgres (`social_accounts.accounts`). */
export const DrizzleSocialAccountIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    SocialAccountIndex,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      return {
        put: (row) =>
          run(
            db
              .insert(accounts)
              .values({ accountId: row.accountId, workspaceId: row.workspaceId, platform: row.platform, held: row.held })
              .onConflictDoUpdate({
                target: accounts.accountId,
                set: { workspaceId: row.workspaceId, platform: row.platform, held: row.held },
              }),
          ).pipe(Effect.asVoid),
        remove: (accountId) => run(db.delete(accounts).where(eq(accounts.accountId, accountId))).pipe(Effect.asVoid),
        connected: (workspaces, except) =>
          workspaces.length === 0
            ? Effect.succeed(0)
            : run(
                db
                  .select({ count: sql<number>`count(*)::int` })
                  .from(accounts)
                  .where(
                    and(
                      inArray(accounts.workspaceId, [...workspaces]),
                      eq(accounts.held, Held.literals[1]),
                      ...(except === null ? [] : [ne(accounts.accountId, except)]),
                    ),
                  ),
              ).pipe(Effect.map((rows) => Number(rows[0]?.count ?? 0))),
      };
    }),
  );

const decodePlatform = Schema.decodeUnknownSync(Platform);
const source = (value: string): TokenSource => (value === "renewal" ? "renewal" : "signIn");

/** The sealed token sets on Postgres (`social_accounts.tokens`). */
export const DrizzleTokenRows = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    TokenRows,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      const rowOf = (row: typeof tokens.$inferSelect) => ({
        accountId: SocialAccountId.make(row.accountId),
        generation: row.generation,
        platform: decodePlatform(row.platform),
        sealed: row.sealed,
        keyId: row.keyId,
        source: source(row.source),
        savedAt: row.savedAt,
      });
      return {
        insert: (row) =>
          run(
            db
              .insert(tokens)
              .values({
                accountId: row.accountId,
                generation: row.generation,
                platform: row.platform,
                sealed: row.sealed,
                keyId: row.keyId,
                source: row.source,
                savedAt: row.savedAt,
              })
              .onConflictDoNothing()
              .returning({ generation: tokens.generation }),
          ).pipe(Effect.map((inserted) => inserted.length > 0)),
        latest: (accountId) =>
          run(
            db.select().from(tokens).where(eq(tokens.accountId, accountId)).orderBy(desc(tokens.generation)).limit(1),
          ).pipe(Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), rowOf))),
        all: (accountId) =>
          run(db.select().from(tokens).where(eq(tokens.accountId, accountId)).orderBy(tokens.generation)).pipe(
            Effect.map((rows) => rows.map(rowOf)),
          ),
        remove: (accountId) => run(db.delete(tokens).where(eq(tokens.accountId, accountId))).pipe(Effect.asVoid),
      };
    }),
  );
