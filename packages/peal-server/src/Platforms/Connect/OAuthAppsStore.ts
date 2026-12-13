import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { TokenCipher } from "../../SocialAccounts/TokenCipher.ts";

/** One BYO OAuth app row as persisted in storage (secret sealed). */
export interface OAuthAppRow {
  readonly id: string;
  readonly workspaceId: WorkspaceId;
  readonly platform: Platform;
  readonly name: string;
  readonly clientId: string;
  readonly sealedClientSecret: string;
  readonly redirectUri: string | null;
  readonly scopes: ReadonlyArray<string>;
  readonly createdAt: DateTime.Utc;
  readonly updatedAt: DateTime.Utc;
}

/** Public metadata for a workspace's BYO OAuth app (never contains `clientSecret`). */
export interface OAuthAppSummary {
  readonly id: string;
  readonly workspaceId: WorkspaceId;
  readonly platform: Platform;
  readonly name: string;
  readonly clientId: string;
  readonly redirectUri: string | null;
  readonly scopes: ReadonlyArray<string>;
  readonly createdAt: DateTime.Utc;
  readonly updatedAt: DateTime.Utc;
}

/** Opened credentials of a BYO OAuth app, in clear only inside the process for OAuth exchange. */
export interface OAuthAppCredentials {
  readonly id: string;
  readonly platform: Platform;
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
  readonly redirectUri: string | null;
  readonly scopes: ReadonlyArray<string>;
}

const summaryOf = (row: OAuthAppRow): OAuthAppSummary => ({
  id: row.id,
  workspaceId: row.workspaceId,
  platform: row.platform,
  name: row.name,
  clientId: row.clientId,
  redirectUri: row.redirectUri,
  scopes: [...row.scopes],
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/** Raw persistence for BYO OAuth apps (`social_accounts.oauth_apps` in Postgres, memory in tests/dev). */
export class OAuthAppsRows extends Context.Service<
  OAuthAppsRows,
  {
    readonly list: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<OAuthAppRow>>;
    readonly get: (
      workspaceId: WorkspaceId,
      id: string,
    ) => Effect.Effect<Option.Option<OAuthAppRow>>;
    readonly getById: (id: string) => Effect.Effect<Option.Option<OAuthAppRow>>;
    readonly insert: (row: OAuthAppRow) => Effect.Effect<void>;
    readonly update: (row: OAuthAppRow) => Effect.Effect<boolean>;
    readonly remove: (workspaceId: WorkspaceId, id: string) => Effect.Effect<boolean>;
  }
>()("Peal/Platforms/OAuthAppsRows") {}

export const MemoryOAuthAppsRows = Layer.sync(OAuthAppsRows, () => {
  const rows = new Map<string, OAuthAppRow>();
  return OAuthAppsRows.of({
    list: (workspaceId) =>
      Effect.sync(() =>
        [...rows.values()]
          .filter((row) => row.workspaceId === workspaceId)
          .toSorted(
            (a, b) => DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt),
          ),
      ),
    get: (workspaceId, id) =>
      Effect.sync(() => {
        const found = rows.get(id);
        return found !== undefined && found.workspaceId === workspaceId
          ? Option.some(found)
          : Option.none();
      }),
    getById: (id) => Effect.sync(() => Option.fromUndefinedOr(rows.get(id))),
    insert: (row) => Effect.sync(() => void rows.set(row.id, row)),
    update: (row) =>
      Effect.sync(() => {
        const existing = rows.get(row.id);
        if (existing === undefined || existing.workspaceId !== row.workspaceId) return false;
        rows.set(row.id, row);
        return true;
      }),
    remove: (workspaceId, id) =>
      Effect.sync(() => {
        const existing = rows.get(id);
        if (existing === undefined || existing.workspaceId !== workspaceId) return false;
        rows.delete(id);
        return true;
      }),
  });
});

/** Sealed storage for workspace BYO OAuth apps: secrets are encrypted with `TokenCipher` and never returned over API. */
export class OAuthAppsStore extends Context.Service<
  OAuthAppsStore,
  {
    readonly list: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<OAuthAppSummary>>;
    readonly get: (
      workspaceId: WorkspaceId,
      id: string,
    ) => Effect.Effect<Option.Option<OAuthAppSummary>>;
    readonly credentials: (
      workspaceId: WorkspaceId,
      id: string,
    ) => Effect.Effect<Option.Option<OAuthAppCredentials>>;
    /** Opens a BYO OAuth app by its primary id, for token renewal/revocation where only `secret.oauthAppId` is held. */
    readonly credentialsById: (id: string) => Effect.Effect<Option.Option<OAuthAppCredentials>>;
    readonly create: (input: {
      readonly id: string;
      readonly workspaceId: WorkspaceId;
      readonly platform: Platform;
      readonly name: string;
      readonly clientId: string;
      readonly clientSecret: string;
      readonly redirectUri: string | null;
      readonly scopes: ReadonlyArray<string>;
    }) => Effect.Effect<OAuthAppSummary>;
    readonly update: (
      workspaceId: WorkspaceId,
      id: string,
      patch: {
        readonly name?: string;
        readonly clientId?: string;
        readonly clientSecret?: string;
        readonly redirectUri?: string | null;
        readonly scopes?: ReadonlyArray<string>;
      },
    ) => Effect.Effect<Option.Option<OAuthAppSummary>>;
    readonly remove: (workspaceId: WorkspaceId, id: string) => Effect.Effect<boolean>;
  }
>()("Peal/Platforms/OAuthAppsStore") {}

export const ScopesJson = Schema.String.pipe(Schema.Array, Schema.fromJsonString);

export const OAuthAppsStoreLive = Layer.effect(
  OAuthAppsStore,
  Effect.gen(function* () {
    const rows = yield* OAuthAppsRows;
    const cipher = yield* TokenCipher;
    const aadOf = (workspaceId: WorkspaceId, id: string) => `oauth-app:${workspaceId}:${id}`;

    return OAuthAppsStore.of({
      list: (workspaceId) => Effect.map(rows.list(workspaceId), (all) => all.map(summaryOf)),
      get: (workspaceId, id) => Effect.map(rows.get(workspaceId, id), Option.map(summaryOf)),
      credentials: (workspaceId, id) =>
        Effect.gen(function* () {
          const found = yield* rows.get(workspaceId, id);
          if (Option.isNone(found)) return Option.none();
          const row = found.value;
          const opened = yield* cipher
            .open(row.sealedClientSecret, aadOf(workspaceId, id))
            .pipe(Effect.option);

          return Option.map(opened, (plain) => ({
            id: row.id,
            platform: row.platform,
            clientId: row.clientId,
            clientSecret: Redacted.make(plain),
            redirectUri: row.redirectUri,
            scopes: [...row.scopes],
          }));
        }),
      credentialsById: (id) =>
        Effect.gen(function* () {
          const found = yield* rows.getById(id);
          if (Option.isNone(found)) return Option.none();
          const row = found.value;
          const opened = yield* cipher
            .open(row.sealedClientSecret, aadOf(row.workspaceId, row.id))
            .pipe(Effect.option);

          return Option.map(opened, (plain) => ({
            id: row.id,
            platform: row.platform,
            clientId: row.clientId,
            clientSecret: Redacted.make(plain),
            redirectUri: row.redirectUri,
            scopes: [...row.scopes],
          }));
        }),
      create: (input) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          const sealedClientSecret = yield* cipher.seal(
            input.clientSecret,
            aadOf(input.workspaceId, input.id),
          );
          const row: OAuthAppRow = {
            id: input.id,
            workspaceId: input.workspaceId,
            platform: input.platform,
            name: input.name,
            clientId: input.clientId,
            sealedClientSecret,
            redirectUri: input.redirectUri,
            scopes: [...input.scopes],
            createdAt: now,
            updatedAt: now,
          };
          yield* rows.insert(row);

          return summaryOf(row);
        }),
      update: (workspaceId, id, patch) =>
        Effect.gen(function* () {
          const found = yield* rows.get(workspaceId, id);
          if (Option.isNone(found)) return Option.none();
          const existing = found.value;
          const now = yield* DateTime.now;
          const sealedClientSecret =
            patch.clientSecret === undefined
              ? existing.sealedClientSecret
              : yield* cipher.seal(patch.clientSecret, aadOf(workspaceId, id));
          const updated: OAuthAppRow = {
            ...existing,
            name: patch.name ?? existing.name,
            clientId: patch.clientId ?? existing.clientId,
            sealedClientSecret,
            redirectUri: patch.redirectUri === undefined ? existing.redirectUri : patch.redirectUri,
            scopes: patch.scopes === undefined ? existing.scopes : [...patch.scopes],
            updatedAt: now,
          };
          const ok = yield* rows.update(updated);

          return ok ? Option.some(summaryOf(updated)) : Option.none();
        }),
      remove: (workspaceId, id) => rows.remove(workspaceId, id),
    });
  }),
);
