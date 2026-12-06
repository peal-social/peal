import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import * as SQL from "@alchemy.run/sql/Postgres";
import { and, desc, eq, inArray, lte, ne, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  AccountIndex as SocialAccountIndex,
  Held,
} from "peal-domain-social-accounts/Account/AccountIndex";
import { Platform } from "peal-domain-social-accounts/Platform";
import {
  type OAuthAppRow,
  OAuthAppsRows,
  ScopesJson,
} from "../Platforms/Connect/OAuthAppsStore.ts";
import { SignInStore } from "../Platforms/Connect/SignInStore.ts";
import { MastodonApps } from "../Platforms/Mastodon/MastodonApps.ts";
import { DataDeletions, MetaApp } from "./DataDeletions.ts";
import { accounts, dataDeletions, mastodonApps, oauthApps, signIns, tokens } from "./schema.ts";
import { TokenCipher } from "./TokenCipher.ts";
import { TokenRows, type TokenSource } from "./TokenRows.ts";

/** Runs each query in the Layer's scope, which owns the pool; a failed query is a defect. */
const runner = Effect.gen(function* () {
  const scope = yield* Effect.scope;
  return <A, E, R>(query: Effect.Effect<A, E, R>) => query.pipe(Scope.provide(scope), Effect.orDie);
});

/** The SocialAccountIndex on Postgres (`social_accounts.accounts`). */
export const DrizzleSocialAccountIndex = <E, R>(
  url: Effect.Effect<Redacted.Redacted<string>, E, R>,
) =>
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
              .values({
                accountId: row.accountId,
                workspaceId: row.workspaceId,
                platform: row.platform,
                held: row.held,
                platformAccountId: row.platformAccountId ?? null,
              })
              .onConflictDoUpdate({
                target: accounts.accountId,
                set: {
                  workspaceId: row.workspaceId,
                  platform: row.platform,
                  held: row.held,
                  // A row that names none keeps the id it has.
                  platformAccountId: sql`coalesce(excluded.platform_account_id, ${accounts.platformAccountId})`,
                },
              }),
          ).pipe(Effect.asVoid),
        remove: (accountId) =>
          run(db.delete(accounts).where(eq(accounts.accountId, accountId))).pipe(Effect.asVoid),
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
        holding: (platform, platformAccountId) =>
          run(
            db
              .select({ accountId: accounts.accountId })
              .from(accounts)
              .where(
                and(
                  eq(accounts.platform, platform),
                  eq(accounts.platformAccountId, platformAccountId),
                  eq(accounts.held, Held.literals[1]),
                ),
              ),
          ).pipe(Effect.map((rows) => rows.map((row) => SocialAccountId.make(row.accountId)))),
      };
    }),
  );

/** What sign-ins keep between their steps, on Postgres (`social_accounts.sign_ins`). */
export const DrizzleSignInStore = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    SignInStore,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      return SignInStore.of({
        put: (kept) =>
          run(
            db
              .insert(signIns)
              .values({
                key: kept.key,
                sealed: kept.sealed,
                expiresAt: new Date(DateTime.toEpochMillis(kept.expiresAt)),
              })
              .onConflictDoUpdate({
                target: signIns.key,
                set: {
                  sealed: kept.sealed,
                  expiresAt: new Date(DateTime.toEpochMillis(kept.expiresAt)),
                },
              }),
          ).pipe(Effect.asVoid),
        take: (key) =>
          Effect.gen(function* () {
            const now = yield* DateTime.nowAsDate;
            const rows = yield* run(db.delete(signIns).where(eq(signIns.key, key)).returning());
            const row = rows[0];
            return row === undefined || row.expiresAt <= now
              ? Option.none()
              : Option.some(row.sealed);
          }),
        purge: (now) =>
          run(
            db
              .delete(signIns)
              .where(lte(signIns.expiresAt, new Date(DateTime.toEpochMillis(now))))
              .returning({ key: signIns.key }),
          ).pipe(Effect.map((rows) => rows.length)),
      });
    }),
  );

const decodeApp = (value: unknown) => Schema.decodeUnknownEffect(MetaApp)(value).pipe(Effect.orDie);

/** The data deletion requests on Postgres (`social_accounts.data_deletions`). */
export const DrizzleDataDeletions = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    DataDeletions,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      return DataDeletions.of({
        record: (deletion) =>
          run(
            db
              .insert(dataDeletions)
              .values({
                code: deletion.code,
                app: deletion.app,
                accountsRemoved: deletion.accountsRemoved,
                requestedAt: new Date(DateTime.toEpochMillis(deletion.requestedAt)),
                completedAt: new Date(DateTime.toEpochMillis(deletion.completedAt)),
              })
              .onConflictDoNothing({ target: dataDeletions.code }),
          ).pipe(Effect.asVoid),
        find: (code) =>
          run(db.select().from(dataDeletions).where(eq(dataDeletions.code, code))).pipe(
            Effect.flatMap((rows) =>
              Effect.transposeOption(
                Option.map(Option.fromUndefinedOr(rows[0]), (row) =>
                  decodeApp(row.app).pipe(
                    Effect.map((app) => ({
                      code: row.code,
                      app,
                      accountsRemoved: row.accountsRemoved,
                      requestedAt: DateTime.makeUnsafe(row.requestedAt),
                      completedAt: DateTime.makeUnsafe(row.completedAt),
                    })),
                  ),
                ),
              ),
            ),
          ),
      });
    }),
  );

/** The Mastodon apps on Postgres (`social_accounts.mastodon_apps`), each secret sealed. */
export const DrizzleMastodonApps = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    MastodonApps,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      const cipher = yield* TokenCipher;
      const contextOf = (instance: string, redirectUri: string) =>
        `mastodon-app:${instance}\n${redirectUri}`;
      return MastodonApps.of({
        find: (instance, redirectUri) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(mastodonApps)
                .where(
                  and(
                    eq(mastodonApps.instance, instance),
                    eq(mastodonApps.redirectUri, redirectUri),
                  ),
                ),
            );
            const row = rows[0];
            if (row === undefined) return Option.none();
            const secret = yield* cipher
              .open(row.sealedSecret, contextOf(instance, redirectUri))
              .pipe(Effect.option);
            return Option.map(secret, (clientSecret) => ({
              instance,
              redirectUri,
              clientId: row.clientId,
              clientSecret,
              scopes: row.scopes,
            }));
          }),
        save: (app) =>
          Effect.gen(function* () {
            const sealedSecret = yield* cipher.seal(
              app.clientSecret,
              contextOf(app.instance, app.redirectUri),
            );
            yield* run(
              db
                .insert(mastodonApps)
                .values({
                  instance: app.instance,
                  redirectUri: app.redirectUri,
                  clientId: app.clientId,
                  sealedSecret,
                  scopes: app.scopes,
                })
                .onConflictDoUpdate({
                  target: [mastodonApps.instance, mastodonApps.redirectUri],
                  set: { clientId: app.clientId, sealedSecret, scopes: app.scopes },
                }),
            );
          }),
      });
    }),
  );

const decodePlatform = (value: unknown) =>
  Schema.decodeUnknownEffect(Platform)(value).pipe(Effect.orDie);
const source = (value: string): TokenSource => (value === "renewal" ? "renewal" : "signIn");

/** The sealed token sets on Postgres (`social_accounts.tokens`). */
export const DrizzleTokenRows = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    TokenRows,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      const scope = yield* Effect.scope;
      // A small pool of its own for the renewals' locks, each held by a transaction for one renewal.
      const locks = yield* SQL.Postgres({ url, maxConnections: 4 });
      const rowOf = (row: typeof tokens.$inferSelect) =>
        decodePlatform(row.platform).pipe(
          Effect.map((platform) => ({
            accountId: SocialAccountId.make(row.accountId),
            generation: row.generation,
            platform,
            sealed: row.sealed,
            keyId: row.keyId,
            source: source(row.source),
            savedAt: row.savedAt,
          })),
        );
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
            db
              .select()
              .from(tokens)
              .where(eq(tokens.accountId, accountId))
              .orderBy(desc(tokens.generation))
              .limit(1),
          ).pipe(
            Effect.flatMap((rows) =>
              Effect.transposeOption(Option.map(Option.fromUndefinedOr(rows[0]), rowOf)),
            ),
          ),
        all: (accountId) =>
          run(
            db
              .select()
              .from(tokens)
              .where(eq(tokens.accountId, accountId))
              .orderBy(tokens.generation),
          ).pipe(Effect.flatMap((rows) => Effect.forEach(rows, rowOf))),
        othersOn: (platform, except) =>
          run(
            db
              .selectDistinctOn([tokens.accountId])
              .from(tokens)
              .where(and(eq(tokens.platform, platform), ne(tokens.accountId, except)))
              .orderBy(tokens.accountId, desc(tokens.generation)),
          ).pipe(Effect.flatMap((rows) => Effect.forEach(rows, rowOf))),
        remove: (accountId) =>
          run(db.delete(tokens).where(eq(tokens.accountId, accountId))).pipe(Effect.asVoid),
        removeOne: (accountId, generation) =>
          run(
            db
              .delete(tokens)
              .where(and(eq(tokens.accountId, accountId), eq(tokens.generation, generation))),
          ).pipe(Effect.asVoid),
        // An advisory lock per account, held by a transaction around the effect and released at its end
        // (or when its connection drops): every runner on the database waits its turn.
        exclusive: <A, E>(accountId: SocialAccountId, effect: Effect.Effect<A, E>) =>
          locks
            .withTransaction(
              locks`SELECT pg_advisory_xact_lock(hashtext(${`peal/token-renewal/${accountId}`}))`.pipe(
                Effect.orDie,
                Effect.andThen(Effect.result(effect)),
              ),
            )
            .pipe(
              Scope.provide(scope),
              Effect.orDie,
              Effect.flatMap((result) =>
                result._tag === "Success"
                  ? Effect.succeed(result.success)
                  : Effect.fail(result.failure),
              ),
            ),
      };
    }),
  );

/** Workspace BYO OAuth apps on Postgres (`social_accounts.oauth_apps`), secrets sealed. */
export const DrizzleOAuthAppsRows = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    OAuthAppsRows,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const run = yield* runner;
      const decodeRow = (row: typeof oauthApps.$inferSelect): Effect.Effect<OAuthAppRow> =>
        Effect.map(decodePlatform(row.platform), (platform) => ({
          id: row.id,
          workspaceId: WorkspaceId.make(row.workspaceId),
          platform,
          name: row.name,
          clientId: row.clientId,
          sealedClientSecret: row.sealedClientSecret,
          redirectUri: row.redirectUri,
          scopes: Option.getOrElse(Schema.decodeOption(ScopesJson)(row.scopes), () => []),
          createdAt: DateTime.makeUnsafe(row.createdAt),
          updatedAt: DateTime.makeUnsafe(row.updatedAt),
        }));
      return OAuthAppsRows.of({
        list: (workspaceId) =>
          run(
            db
              .select()
              .from(oauthApps)
              .where(eq(oauthApps.workspaceId, workspaceId))
              .orderBy(desc(oauthApps.createdAt)),
          ).pipe(Effect.flatMap((rows) => Effect.forEach(rows, decodeRow))),
        get: (workspaceId, id) =>
          run(
            db
              .select()
              .from(oauthApps)
              .where(and(eq(oauthApps.workspaceId, workspaceId), eq(oauthApps.id, id))),
          ).pipe(
            Effect.flatMap((rows) =>
              rows[0] === undefined
                ? Effect.succeed(Option.none<OAuthAppRow>())
                : Effect.asSome(decodeRow(rows[0])),
            ),
          ),
        getById: (id) =>
          run(db.select().from(oauthApps).where(eq(oauthApps.id, id))).pipe(
            Effect.flatMap((rows) =>
              rows[0] === undefined
                ? Effect.succeed(Option.none<OAuthAppRow>())
                : Effect.asSome(decodeRow(rows[0])),
            ),
          ),
        insert: (row) =>
          run(
            db.insert(oauthApps).values({
              id: row.id,
              workspaceId: row.workspaceId,
              platform: row.platform,
              name: row.name,
              clientId: row.clientId,
              sealedClientSecret: row.sealedClientSecret,
              redirectUri: row.redirectUri,
              scopes: JSON.stringify(row.scopes),
              createdAt: DateTime.toDateUtc(row.createdAt),
              updatedAt: DateTime.toDateUtc(row.updatedAt),
            }),
          ).pipe(Effect.asVoid),
        update: (row) =>
          run(
            db
              .update(oauthApps)
              .set({
                name: row.name,
                clientId: row.clientId,
                sealedClientSecret: row.sealedClientSecret,
                redirectUri: row.redirectUri,
                scopes: JSON.stringify(row.scopes),
                updatedAt: DateTime.toDateUtc(row.updatedAt),
              })
              .where(and(eq(oauthApps.workspaceId, row.workspaceId), eq(oauthApps.id, row.id)))
              .returning({ id: oauthApps.id }),
          ).pipe(Effect.map((updated) => updated.length > 0)),
        remove: (workspaceId, id) =>
          run(
            db
              .delete(oauthApps)
              .where(and(eq(oauthApps.workspaceId, workspaceId), eq(oauthApps.id, id)))
              .returning({ id: oauthApps.id }),
          ).pipe(Effect.map((deleted) => deleted.length > 0)),
      });
    }),
  );
