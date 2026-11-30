import { UserId } from "peal-domain-shared/User.id";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import { Mac } from "effect/crypto";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Base64Url } from "effect/encoding";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/** Whom an unsubscribe token is for, and which generation of their links. */
export interface Holder {
  readonly userId: UserId;
  readonly generation: number;
}

/**
 * The weekly digest's one-click unsubscribe tokens (RFC 8058): signed with
 * the server's secret for one person and one generation of their digest.
 * They never expire; turning the digest on again moves the generation,
 * which the model's `StopDigest` compares, so every token sent before stops
 * nothing.
 */
export class DigestLinks extends Context.Service<
  DigestLinks,
  {
    readonly tokenOf: (userId: UserId, generation: number) => Effect.Effect<string>;
    /** The holder a token was signed for; none for any other string. */
    readonly read: (token: string) => Effect.Effect<Option.Option<Holder>>;
  }
>()("Peal/Notifications/DigestLinks") {}

const encoder = new TextEncoder();

// The label the tokens' key is derived with, apart from any other use of
// the secret, and what each tag signs, apart from anything else: the former
// server's, so the links it sent stay good.
const keyLabel = "peal-weekly-digest-unsubscribe-key-v1";
const purpose = "peal-weekly-digest-unsubscribe-v1:";

const decodeUserId = Schema.decodeUnknownOption(UserId);
const decodeGeneration = Schema.decodeUnknownOption(
  Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
);
const signed = (userId: string, generation: number) => encoder.encode(`${purpose}${userId}:${String(generation)}`);

/**
 * Tokens written `<user>.<generation>.<tag>`, the tag the HMAC-SHA256 of
 * both with a key derived from the server's secret (`BETTER_AUTH_SECRET`,
 * else `fallback`, the in-memory entry's), in base64url: safe in a path
 * segment. Changing the secret revokes every token.
 */
export const DigestLinksLive = (fallback: Redacted.Redacted<string>) =>
  Layer.effect(
    DigestLinks,
    Effect.gen(function* () {
      const secret = yield* Config.Redacted("BETTER_AUTH_SECRET").pipe(Config.withDefault(fallback));
      const mac = yield* Mac.Mac;
      // A key of its own, the HMAC of the label with the secret, so no other
      // use of the secret can yield a token's tag, whatever it signs.
      const key = yield* Mac.key(Mac.hmacSha256, encoder.encode(Redacted.value(secret))).pipe(
        Effect.flatMap((root) => mac.sign(root, encoder.encode(keyLabel))),
        Effect.flatMap((derived) => Mac.key(Mac.hmacSha256, derived)),
        Effect.orDie,
      );
      return DigestLinks.of({
        tokenOf: (userId, generation) =>
          mac.sign(key, signed(userId, generation)).pipe(
            Effect.map((tag) => `${userId}.${String(generation)}.${Base64Url.encode(tag)}`),
            Effect.orDie,
          ),
        read: (token) => {
          const parts = token.split(".");
          const [user, generation, written] = parts;
          const holder = Option.all({
            userId: decodeUserId(user),
            generation: decodeGeneration(generation),
            tag: Option.fromUndefinedOr(written).pipe(
              Option.filter((tag) => tag !== ""),
              Option.flatMap((tag) => Result.getSuccess(Base64Url.decode(tag))),
            ),
          }).pipe(Option.filter(() => parts.length === 3));
          return Option.match(holder, {
            onNone: () => Effect.succeedNone,
            onSome: ({ userId, generation: links, tag }) =>
              mac.verify(key, tag, signed(userId, links)).pipe(
                Effect.map((valid) => (valid ? Option.some({ userId, generation: links }) : Option.none())),
                Effect.orElseSucceed(() => Option.none()),
              ),
          });
        },
      });
    }),
  ).pipe(Layer.provide(Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))));
