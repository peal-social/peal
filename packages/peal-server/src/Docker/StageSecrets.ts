import { createECDH } from "node:crypto";
import { makeRandom } from "alchemy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

/**
 * The secrets that are Peal's own, which no outside service issues: a
 * server's stage generates each once (`Alchemy.Random`, 32 random bytes),
 * keeps it in the stack's encrypted state, and binds the same value onto
 * the Api and every runner (`bindServerSettings`), so a deploy keeps it
 * and every process agrees. The operator's environment, or `.env`, still
 * wins for any of them: the sandbox keeps the keys it was given before the
 * stack made them. A developer's stage derives its own from its name
 * (`localSecrets` in `Settings.ts`).
 *
 * Losing the stack's state loses these: what they sealed or wrapped (the
 * connected accounts' tokens, the legal and billing keys) no longer opens.
 */
export interface StageSecret {
  /** The setting the server reads. */
  readonly name: string;
  /** The `Alchemy.Random` that holds its bytes, by id. */
  readonly random: string;
  /** The setting's text, from the 32 random bytes as hex. */
  readonly format: (hex: string) => string;
}

/** The token keyring's one key, `stage-1:<base64 of 32 bytes>` (`SocialAccounts/TokenCipher.ts`). */
export const tokenKeysOf = (hex: string): string => `stage-1:${Buffer.from(hex, "hex").toString("base64")}`;

/**
 * Bluesky's OAuth client key, `stage-1:<base64url of the private JWK>`, an
 * ES256 key whose private scalar is the 32 random bytes
 * (`Platforms/Bluesky/BlueskySettings.ts`). Bytes past the curve's order,
 * one chance in four billion, fail the deploy rather than give a bad key.
 */
export const blueskyClientKeysOf = (hex: string): string => {
  const ecdh = createECDH("prime256v1");
  const scalar = Buffer.from(hex, "hex");
  ecdh.setPrivateKey(scalar);
  const point = ecdh.getPublicKey();
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: point.subarray(1, 33).toString("base64url"),
    y: point.subarray(33, 65).toString("base64url"),
    d: scalar.toString("base64url"),
  };
  return `stage-1:${Buffer.from(JSON.stringify(jwk)).toString("base64url")}`;
};

const asText = (hex: string): string => hex;

export const stageSecrets: ReadonlyArray<StageSecret> = [
  // Better Auth's signing secret, which the digest's and the contract
  // requests' links are signed with too, and invitees' addresses digested
  // with, on the Api and the runners alike.
  { name: "BETTER_AUTH_SECRET", random: "AuthSecret", format: asText },
  { name: "PEAL_TOKEN_KEYS", random: "TokenKey", format: tokenKeysOf },
  { name: "PEAL_VISITOR_SALT", random: "VisitorSalt", format: asText },
  { name: "PEAL_INBOX_DIGEST_KEY", random: "InboxDigestKey", format: asText },
  { name: "PEAL_LEGAL_ROOT_KEY", random: "LegalRootKey", format: asText },
  { name: "PEAL_BILLING_ROOT_KEY", random: "BillingRootKey", format: asText },
  { name: "PEAL_ACCESS_ROOT_KEY", random: "AccessRootKey", format: asText },
  { name: "BLUESKY_CLIENT_KEYS", random: "BlueskyClientKey", format: blueskyClientKeysOf },
];

/** A stage secret's value, generated once in the stack's state. */
export const generated = (secret: StageSecret) =>
  makeRandom(secret.random, { bytes: 32 }).pipe(
    // Data first: an Output's own `pipe` is untyped.
    Effect.map((text) => Output.map(text, (value) => Redacted.make(secret.format(Redacted.value(value))))),
  );
