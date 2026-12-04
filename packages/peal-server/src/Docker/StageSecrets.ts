import { createECDH, createHash } from "node:crypto";
import { makeRandom } from "alchemy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { DeployStandIns } from "../DeployStandIns.ts";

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
export const tokenKeysOf = (hex: string): string =>
  `stage-1:${Buffer.from(hex, "hex").toString("base64")}`;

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
  { name: "PEAL_RECEIPT_KEY", random: "ReceiptKey", format: asText },
  { name: "BLUESKY_CLIENT_KEYS", random: "BlueskyClientKey", format: blueskyClientKeysOf },
];

/** A stage secret's value, generated once in the stack's state. */
export const generated = (secret: StageSecret) =>
  makeRandom(secret.random, { bytes: 32 }).pipe(
    // Data first: an Output's own `pipe` is untyped.
    Effect.map((text) =>
      Output.map(text, (value) => Redacted.make(secret.format(Redacted.value(value)))),
    ),
  );

/**
 * What a deploy's evaluation reads for a secret the stack generates: a
 * stand-in of the secret's own form, from its name, the same on every
 * machine, so public. Never bound and never served: the processes get the
 * generated value (`bindServerSettings`), which refuses to bind a stand-in.
 */
export const placeholderOf = (secret: StageSecret): string =>
  secret.format(
    createHash("sha256").update(`synthetic:deploy-evaluation:${secret.name}`).digest("hex"),
  );

/** Whether `value` is the public stand-in of the stage secret `name`. */
export const isStandIn = (name: string, value: string): boolean =>
  stageSecrets.some((secret) => secret.name === name && placeholderOf(secret) === value);

/**
 * Runs a deploy's evaluation of a process (the Api's start-up, a cron's
 * jobs) with a stand-in for each secret the stack generates for it. A
 * deploy builds the process to learn the settings it reads, and the checks
 * that refuse a public address without its secret (`digestKeyOf`,
 * `linkSecretOr`, Bluesky's client) run then; a generated value is an
 * Output, known once applied, which no `Config` read sees.
 *
 * The stand-ins are a service (`DeployStandIns`) only those checks read,
 * never a source of `Config`: Alchemy binds every value a `Config` read
 * returns onto the process being built, and onto any process declared
 * inside it (the models' object host, which binds onto the runners' pool),
 * so a stand-in given as `Config` reached the runners in place of the
 * generated secret.
 */
export const whileDeploying =
  (secrets: ReadonlyArray<StageSecret>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    secrets.length === 0
      ? effect
      : effect.pipe(
          Effect.provideService(
            DeployStandIns,
            new Map(secrets.map((secret) => [secret.name, placeholderOf(secret)])),
          ),
        );
