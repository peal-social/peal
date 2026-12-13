import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { secretOrStandIn } from "../DeployStandIns.ts";

/** A keyring entry: its id, and the 32-byte AES key. */
interface Key {
  readonly id: string;
  readonly key: CryptoKey;
}

/** A sealed value that could not be opened: a key no longer in the keyring, or bytes changed. */
export class Unreadable extends Schema.TaggedError<Unreadable, { readonly brand: unique symbol }>()(
  "Unreadable",
  {
    reason: Schema.String,
  },
) {}

/**
 * Seals and opens social accounts' tokens, as the old server's `TokenCipher` did:
 * AES-256-GCM with a random 12-byte IV, the value bound to a context (the
 * account's id) as additional authenticated data, stored as
 * `<keyId>.<iv>.<ciphertext>` in base64url. The keyring is
 * `PEAL_TOKEN_KEYS`, a comma-separated `keyId:base64key` list: the first
 * seals, every one opens, so a key is rotated by putting a new one first.
 */
export class TokenCipher extends Context.Service<
  TokenCipher,
  {
    readonly keyId: string;
    readonly seal: (plain: string, context: string) => Effect.Effect<string>;
    readonly open: (sealed: string, context: string) => Effect.Effect<string, Unreadable>;
  }
>()("Peal/SocialAccounts/TokenCipher") {}

const toBase64Url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");
const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(Buffer.from(text, "base64url"));

const importKey = (raw: Uint8Array<ArrayBuffer>) =>
  Effect.promise(() =>
    crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]),
  );

/** The keyring from `PEAL_TOKEN_KEYS`; a malformed one stops the server, as before. */
const parseKeyring = (value: string) =>
  Effect.forEach(
    value
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry !== ""),
    (entry) => {
      const [id, encoded, ...rest] = entry.split(":");
      const raw: Uint8Array<ArrayBuffer> =
        encoded === undefined ? new Uint8Array() : new Uint8Array(Buffer.from(encoded, "base64"));
      if (
        id === undefined ||
        id === "" ||
        rest.length > 0 ||
        raw.byteLength !== 32 ||
        id.includes(".")
      ) {
        return Effect.die(
          new Error("PEAL_TOKEN_KEYS holds an entry that is not `keyId:base64 of 32 bytes`"),
        );
      }
      return Effect.map(importKey(raw), (key): Key => ({ id, key }));
    },
    { concurrency: 1 },
  );

const cipherOf = (keys: ReadonlyArray<Key>) => {
  const sealing = keys[0];
  if (sealing === undefined) return Effect.die(new Error("PEAL_TOKEN_KEYS holds no key"));
  const byId = new Map(keys.map((key) => [key.id, key.key]));
  const aad = (context: string) => new TextEncoder().encode(context);
  return Effect.succeed(
    TokenCipher.of({
      keyId: sealing.id,
      seal: (plain, context) =>
        Effect.promise(async () => {
          const iv = new Uint8Array(SecureRandom.randomBytesUnsafe(12));
          const sealed = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv, additionalData: aad(context) },
            sealing.key,
            new TextEncoder().encode(plain),
          );
          return `${sealing.id}.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(sealed))}`;
        }),
      open: (sealed, context) =>
        Effect.tryPromise({
          try: async () => {
            const [id, iv, body] = sealed.split(".");
            const key = id === undefined ? undefined : byId.get(id);
            if (key === undefined || iv === undefined || body === undefined)
              throw Unreadable.make({ reason: "no key opens it" });
            const plain = await crypto.subtle.decrypt(
              { name: "AES-GCM", iv: fromBase64Url(iv), additionalData: aad(context) },
              key,
              fromBase64Url(body),
            );
            return new TextDecoder().decode(plain);
          },
          catch: () => Unreadable.make({ reason: "the sealed value does not open" }),
        }),
    }),
  );
};

/** A cipher over the keyring given, as `PEAL_TOKEN_KEYS` writes it. */
export const tokenCipherOf = (keyring: string) =>
  Layer.effect(TokenCipher, Effect.flatMap(parseKeyring(keyring), cipherOf));

/**
 * The cipher from `PEAL_TOKEN_KEYS`. Without it (tests, the local entry),
 * one key drawn when the process starts: what it seals cannot be opened
 * once the process stops, which is right for tokens kept in memory and
 * wrong for a table, so a deployed server must set it.
 */
export const TokenCipherLive = Layer.effect(
  TokenCipher,
  Effect.gen(function* () {
    const keyring = yield* secretOrStandIn("PEAL_TOKEN_KEYS");
    if (Option.isSome(keyring))
      return yield* keyring.value.pipe(Redacted.value, parseKeyring, Effect.flatMap(cipherOf));
    yield* Effect.logWarning(
      "PEAL_TOKEN_KEYS is not set: social accounts' tokens are sealed with a key that lives as long as this process",
    );
    const key = yield* importKey(new Uint8Array(SecureRandom.randomBytesUnsafe(32)));
    return yield* cipherOf([{ id: "process", key }]);
  }),
);
