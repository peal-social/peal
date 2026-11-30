import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { TokenLifetime } from "peal-domain-social-accounts/Token/TokenLifetime";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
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
  account: Schema.optionalKey(Schema.Struct({ id: Schema.String, server: Schema.NullOr(Schema.String) })),
  lifetime: Schema.optionalKey(TokenLifetime),
  scopes: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type Secret = typeof Secret.Type;
// The lifetime's times as JSON text: a set must open as it was sealed.
const SecretJson = Schema.fromJsonString(Schema.toCodecJson(Secret));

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
    /** Keeps a set as the account's next generation, and says which. */
    readonly save: (accountId: SocialAccountId, platform: Platform, secret: Secret, source: TokenSource) => Effect.Effect<number>;
    /** The account's newest set, opened; none when it has none, or none this keyring opens. */
    readonly current: (accountId: SocialAccountId) => Effect.Effect<Option.Option<OpenSet>>;
    /** Hands every set of `from` to `to`, sealed again for its id, with the same generations; then forgets `from`. */
    readonly rebind: (from: SocialAccountId, to: SocialAccountId) => Effect.Effect<void>;
    /** Forgets every set of the account. */
    readonly discard: (accountId: SocialAccountId) => Effect.Effect<void>;
    /** Forgets one set the account never recorded (a sign-in whose command was refused). */
    readonly drop: (accountId: SocialAccountId, generation: number) => Effect.Effect<void>;
  }
>()("Peal/SocialAccounts/TokenVault") {}

export const TokenVaultLive = Layer.effect(
  TokenVault,
  Effect.gen(function* () {
    const rows = yield* TokenRows;
    const cipher = yield* TokenCipher;
    const encode = Schema.encodeSync(SecretJson);
    const decode = Schema.decodeUnknownOption(SecretJson);
    const save = (accountId: SocialAccountId, platform: Platform, secret: Secret, source: TokenSource): Effect.Effect<number> =>
      Effect.gen(function* () {
        const latest = yield* rows.latest(accountId);
        const generation = Option.match(latest, { onNone: () => 1, onSome: (row) => row.generation + 1 });
        const sealed = yield* cipher.seal(encode(secret), accountId);
        const inserted = yield* rows.insert({ accountId, generation, platform, sealed, keyId: cipher.keyId, source, savedAt: new Date() });
        // Another save took this generation meanwhile: take the next one.
        return inserted ? generation : yield* save(accountId, platform, secret, source);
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
          for (const row of yield* rows.all(from)) {
            const plain = yield* cipher.open(row.sealed, from).pipe(Effect.option);
            if (Option.isNone(plain)) continue;
            yield* rows.insert({ ...row, accountId: to, sealed: yield* cipher.seal(plain.value, to), keyId: cipher.keyId });
          }
          yield* rows.remove(from);
        }),
      discard: (accountId) => rows.remove(accountId),
      drop: (accountId, generation) => rows.removeOne(accountId, generation),
    });
  }),
);
