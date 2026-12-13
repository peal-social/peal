import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { TokenLifetime } from "peal-domain-social-accounts/Token/TokenLifetime";
import { TokenCipher } from "./TokenCipher.ts";
import { TokenRows, type TokenSource } from "./TokenRows.ts";

/**
 * What a token set holds, in clear only inside the process, and only for a
 * platform call. Beside the tokens, sealed with them, what the calls made
 * with them need and the model does not keep: the account they reach (its
 * id at the platform, and its server where a platform has many: a
 * Mastodon instance, a Bluesky PDS), how long the set lasts and what it
 * allows, as its sign-in or renewal said. Sets saved before these existed
 * have none of them.
 */
export const Secret = Schema.Struct({
  accessToken: Schema.String,
  refreshToken: Schema.NullOr(Schema.String),
  account: Schema.optionalKey(
    Schema.Struct({ id: Schema.String, server: Schema.NullOr(Schema.String) }),
  ),
  lifetime: Schema.optionalKey(TokenLifetime),
  scopes: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  /**
   * Whose grant the set is at the platform, where one revocation ends
   * every set of that grant (a Google user's consent to Peal's client):
   * revoked only while no other account holds a set of the same grant.
   */
  grant: Schema.optionalKey(Schema.String),
  /**
   * Where a platform binds its tokens to a key the client holds (Bluesky's
   * OAuth, DPoP): the key (a private JWK, as JSON), the authorization server
   * and its token endpoint that renew them, the client id they were issued to,
   * and the client key (`kid`) that authenticated the session, which its renewals sign with.
   */
  dpop: Schema.optionalKey(
    Schema.Struct({
      key: Schema.String,
      issuer: Schema.String,
      tokenEndpoint: Schema.String,
      clientId: Schema.String,
      kid: Schema.optionalKey(Schema.String),
    }),
  ),
  /** When connected using a workspace BYO OAuth app, its id in `social_accounts.oauth_apps`. */
  oauthAppId: Schema.optionalKey(Schema.String),
});
export type Secret = typeof Secret.Type;
// The lifetime's times as JSON text: a set must open as it was sealed.
const SecretJson = Secret.pipe(Schema.toCodecJson, Schema.fromJsonString);

/** An account's set in force, opened. */
export interface OpenSet {
  readonly generation: number;
  readonly platform: Platform;
  readonly secret: Secret;
  readonly source: TokenSource;
  readonly savedAt: Date;
}

/**
 * The social accounts' tokens: sealed with the {@link TokenCipher} for the
 * account's own id and kept in {@link TokenRows}, each set under the next
 * generation. A token never leaves it but to a platform adapter, inside the
 * account's gate: never in an event, a log or a span.
 */
export class TokenVault extends Context.Service<
  TokenVault,
  {
    /** Keeps a set as the account's next generation (strictly above `afterGeneration` when given), and says which. */
    readonly save: (
      accountId: SocialAccountId,
      platform: Platform,
      secret: Secret,
      source: TokenSource,
      afterGeneration?: number,
    ) => Effect.Effect<number>;
    /** The account's newest set, opened; none when it has none, or none this keyring opens. */
    readonly current: (accountId: SocialAccountId) => Effect.Effect<Option.Option<OpenSet>>;
    /** Hands every set of `from` to `to`, sealed again for its id, with the same generations; then forgets `from`. */
    readonly rebind: (from: SocialAccountId, to: SocialAccountId) => Effect.Effect<void>;
    /**
     * Whether another account on the platform holds a set of the same
     * grant (`Secret.grant`): one revocation would end it too.
     */
    readonly grantHeldElsewhere: (
      accountId: SocialAccountId,
      platform: Platform,
      grant: string,
    ) => Effect.Effect<boolean>;
    /**
     * The accounts on the platform whose newest set rests on the grant
     * (`Secret.grant`: the platform's user who signed in), each with that
     * set's generation and when it was saved: whom a platform's data
     * deletion or deauthorization of that user reaches.
     */
    readonly holdersOf: (
      platform: Platform,
      grant: string,
    ) => Effect.Effect<
      ReadonlyArray<{
        readonly accountId: SocialAccountId;
        readonly generation: number;
        readonly savedAt: Date;
      }>
    >;
    /** Forgets every set of the account. */
    readonly discard: (accountId: SocialAccountId) => Effect.Effect<void>;
    /** Forgets one set the account never recorded (a sign-in whose command was refused). */
    readonly drop: (accountId: SocialAccountId, generation: number) => Effect.Effect<void>;
    /** Runs `effect` while no other `exclusive` of the account runs, across the processes (`TokenRows.exclusive`): a renewal. */
    readonly exclusive: <A, E>(
      accountId: SocialAccountId,
      effect: Effect.Effect<A, E>,
    ) => Effect.Effect<A, E>;
  }
>()("Peal/SocialAccounts/TokenVault") {}

export const TokenVaultLive = Layer.effect(
  TokenVault,
  Effect.gen(function* () {
    const rows = yield* TokenRows;
    const cipher = yield* TokenCipher;

    const encode = Schema.encodeEffect(SecretJson);
    const decode = Schema.decodeUnknownOption(SecretJson);
    const save = (
      accountId: SocialAccountId,
      platform: Platform,
      secret: Secret,
      source: TokenSource,
      afterGeneration = 0,
    ): Effect.Effect<number> =>
      Effect.gen(function* () {
        const latest = yield* rows.latest(accountId);
        const generation =
          Math.max(
            Option.match(latest, { onNone: () => 0, onSome: (row) => row.generation }),
            afterGeneration,
          ) + 1;
        const encodedSecret = yield* encode(secret).pipe(Effect.orDie);
        const sealed = yield* cipher.seal(encodedSecret, accountId);
        const inserted = yield* rows.insert({
          accountId,
          generation,
          platform,
          sealed,
          keyId: cipher.keyId,
          source,
          savedAt: yield* DateTime.nowAsDate,
        });

        // Another save took this generation meanwhile: take the next one.
        return inserted
          ? generation
          : yield* save(accountId, platform, secret, source, afterGeneration);
      });
    return TokenVault.of({
      save,
      current: (accountId) =>
        Effect.gen(function* () {
          const latest = yield* rows.latest(accountId);
          if (Option.isNone(latest)) return Option.none();
          const row = latest.value;
          const plain = yield* cipher.open(row.sealed, accountId).pipe(Effect.option);

          return Option.map(Option.flatMap(plain, decode), (secret) => ({
            generation: row.generation,
            platform: row.platform,
            secret,
            source: row.source,
            savedAt: row.savedAt,
          }));
        }),
      rebind: (from, to) =>
        Effect.gen(function* () {
          const sourceRows = yield* rows.all(from);
          const existing = yield* rows.latest(to);
          let hasOwnNewerSet = false;
          if (Option.isSome(existing)) {
            const matchingFrom = sourceRows.find(
              (row) => row.generation === existing.value.generation,
            );
            if (matchingFrom === undefined) {
              hasOwnNewerSet = true;
            } else {
              const [plainTo, plainFrom] = yield* Effect.all(
                [
                  cipher.open(existing.value.sealed, to).pipe(Effect.option),
                  cipher.open(matchingFrom.sealed, from).pipe(Effect.option),
                ],
                { concurrency: 1 },
              );
              hasOwnNewerSet =
                Option.isNone(plainTo) ||
                Option.isNone(plainFrom) ||
                plainTo.value !== plainFrom.value;
            }
          }
          // Never copy older rows from `from` onto `to` if `to` already holds an independent
          // token set (e.g. a member reconnected `to` before `Departure` ran `rebind`).
          if (!hasOwnNewerSet) {
            for (const row of sourceRows) {
              const plain = yield* cipher.open(row.sealed, from).pipe(Effect.option);
              if (Option.isNone(plain)) continue;
              yield* rows.insert({
                ...row,
                accountId: to,
                sealed: yield* cipher.seal(plain.value, to),
                keyId: cipher.keyId,
              });
            }
          }
          yield* rows.remove(from);
        }),
      grantHeldElsewhere: (accountId, platform, grant) =>
        Effect.gen(function* () {
          for (const row of yield* rows.othersOn(platform, accountId)) {
            const plain = yield* cipher.open(row.sealed, row.accountId).pipe(Effect.option);
            if (Option.exists(Option.flatMap(plain, decode), (secret) => secret.grant === grant))
              return true;
          }

          return false;
        }),
      holdersOf: (platform, grant) =>
        Effect.gen(function* () {
          const held: Array<{
            readonly accountId: SocialAccountId;
            readonly generation: number;
            readonly savedAt: Date;
          }> = [];
          for (const row of yield* rows.othersOn(platform, SocialAccountId.make(""))) {
            const plain = yield* cipher.open(row.sealed, row.accountId).pipe(Effect.option);
            if (Option.exists(Option.flatMap(plain, decode), (secret) => secret.grant === grant)) {
              held.push({
                accountId: row.accountId,
                generation: row.generation,
                savedAt: row.savedAt,
              });
            }
          }

          return held;
        }),
      discard: (accountId) => rows.remove(accountId),
      drop: (accountId, generation) => rows.removeOne(accountId, generation),
      exclusive: rows.exclusive,
    });
  }),
);
