import { and, eq } from "drizzle-orm";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import type { KeyId } from "peal-domain-access/Key/Key.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { sharedDrizzle } from "../SharedDrizzle.ts";
import { TokenCipher } from "../SocialAccounts/TokenCipher.ts";
import { apiKeySecrets } from "./KeySecretsSchema.ts";

/** One sealed workspace API key secret row. Never holds plaintext. */
export interface ApiKeySecretRow {
  readonly workspaceId: WorkspaceId;
  readonly keyId: KeyId;
  /** `<keyId>.<iv>.<ciphertext>`, bound to `apiKey:<workspaceId>:<keyId>`. */
  readonly sealed: string;
  readonly cipherKeyId: string;
  readonly savedAt: Date;
}

const aadOf = (workspaceId: WorkspaceId, keyId: KeyId): string => `apiKey:${workspaceId}:${keyId}`;

/**
 * Storage for sealed workspace API key secrets (`auth.api_key_secrets` on
 * Postgres; in-memory Map in tests and the local entry).
 */
export class ApiKeySecretRows extends Context.Service<
  ApiKeySecretRows,
  {
    readonly put: (row: ApiKeySecretRow) => Effect.Effect<void>;
    readonly get: (
      workspaceId: WorkspaceId,
      keyId: KeyId,
    ) => Effect.Effect<Option.Option<ApiKeySecretRow>>;
    readonly remove: (workspaceId: WorkspaceId, keyId: KeyId) => Effect.Effect<void>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Auth/ApiKeySecretRows") {}

export const MemoryApiKeySecretRows = Layer.sync(ApiKeySecretRows, () => {
  const rows = new Map<string, ApiKeySecretRow>();
  const keyOf = (workspaceId: WorkspaceId, keyId: KeyId) => `${workspaceId}\u0000${keyId}`;
  return {
    put: (row) =>
      Effect.sync(() => {
        rows.set(keyOf(row.workspaceId, row.keyId), row);
      }),
    get: (workspaceId, keyId) =>
      Effect.sync(() => Option.fromUndefinedOr(rows.get(keyOf(workspaceId, keyId)))),
    remove: (workspaceId, keyId) =>
      Effect.sync(() => {
        rows.delete(keyOf(workspaceId, keyId));
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        const prefix = `${workspaceId}\u0000`;
        for (const k of rows.keys()) {
          if (k.startsWith(prefix)) rows.delete(k);
        }
      }),
  };
});

export const DrizzleApiKeySecretRows = <E, R>(
  url: Effect.Effect<Redacted.Redacted<string>, E, R>,
) =>
  Layer.effect(
    ApiKeySecretRows,
    Effect.gen(function* () {
      const { db, scope } = yield* sharedDrizzle(url);
      const run = <A, E2, R2>(query: Effect.Effect<A, E2, R2>) =>
        query.pipe(Scope.provide(scope), Effect.orDie);

      return {
        put: (row) =>
          run(
            db
              .insert(apiKeySecrets)
              .values({ ...row })
              .onConflictDoUpdate({
                target: [apiKeySecrets.workspaceId, apiKeySecrets.keyId],
                set: {
                  sealed: row.sealed,
                  cipherKeyId: row.cipherKeyId,
                  savedAt: row.savedAt,
                },
              }),
          ).pipe(Effect.asVoid),
        get: (workspaceId, keyId) =>
          run(
            db
              .select()
              .from(apiKeySecrets)
              .where(
                and(eq(apiKeySecrets.workspaceId, workspaceId), eq(apiKeySecrets.keyId, keyId)),
              )
              .limit(1),
          ).pipe(
            Effect.map((found) =>
              Option.map(Option.fromUndefinedOr(found[0]), (row) => ({
                workspaceId,
                keyId,
                sealed: row.sealed,
                cipherKeyId: row.cipherKeyId,
                savedAt: row.savedAt,
              })),
            ),
          ),
        remove: (workspaceId, keyId) =>
          run(
            db
              .delete(apiKeySecrets)
              .where(
                and(eq(apiKeySecrets.workspaceId, workspaceId), eq(apiKeySecrets.keyId, keyId)),
              ),
          ).pipe(Effect.asVoid),
        removeWorkspace: (workspaceId) =>
          run(db.delete(apiKeySecrets).where(eq(apiKeySecrets.workspaceId, workspaceId))).pipe(
            Effect.asVoid,
          ),
      };
    }),
  );

/**
 * Seals and reveals workspace API key secrets using Peal's `TokenCipher`
 * (`PEAL_TOKEN_KEYS`) with AAD bound to `apiKey:<workspaceId>:<keyId>`.
 */
export class ApiKeySecrets extends Context.Service<
  ApiKeySecrets,
  {
    readonly save: (workspaceId: WorkspaceId, keyId: KeyId, secret: string) => Effect.Effect<void>;
    readonly reveal: (
      workspaceId: WorkspaceId,
      keyId: KeyId,
    ) => Effect.Effect<Option.Option<string>>;
    readonly remove: (workspaceId: WorkspaceId, keyId: KeyId) => Effect.Effect<void>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Auth/ApiKeySecrets") {}

export const ApiKeySecretsLive = Layer.effect(
  ApiKeySecrets,
  Effect.gen(function* () {
    const rows = yield* ApiKeySecretRows;
    const cipher = yield* TokenCipher;

    return ApiKeySecrets.of({
      save: (workspaceId, keyId, secret) =>
        Effect.gen(function* () {
          const sealed = yield* cipher.seal(secret, aadOf(workspaceId, keyId)).pipe(Effect.orDie);
          const now = yield* DateTime.now;
          yield* rows.put({
            workspaceId,
            keyId,
            sealed,
            cipherKeyId: cipher.keyId,
            savedAt: DateTime.toDateUtc(now),
          });
        }),
      reveal: (workspaceId, keyId) =>
        Effect.gen(function* () {
          const found = yield* rows.get(workspaceId, keyId);
          if (Option.isNone(found)) return Option.none();
          return yield* cipher
            .open(found.value.sealed, aadOf(workspaceId, keyId))
            .pipe(Effect.option);
        }),
      remove: (workspaceId, keyId) => rows.remove(workspaceId, keyId),
      removeWorkspace: (workspaceId) => rows.removeWorkspace(workspaceId),
    });
  }),
);
