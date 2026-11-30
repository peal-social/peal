import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { HeaderSetId } from "peal-domain-webhooks/Endpoint/Headers";
import { SecretId } from "peal-domain-webhooks/Endpoint/Secret";
import { NotConfigured } from "peal-domain-webhooks/Receivers.external";
import { TokenCipher } from "../SocialAccounts/TokenCipher.ts";
import { type Keep, SecretRows } from "./SecretRows.ts";

/** What every secret starts with, so it is told from other keys (the Standard Webhooks specification's prefix). */
export const secretPrefix = "whsec_";

/** How many random bytes a secret holds: the specification asks 24 to 64. */
export const secretBytes = 32;

/** How long a secret or a header set drawn for a command may wait for the endpoint to record it. */
export const unrecordedFor = Duration.minutes(15);

/** A header a change keeps without giving its value again: the value is copied from the endpoint's set, for the same origin only. */
export interface KeptHeader {
  readonly name: string;
  readonly value: Redacted.Redacted<string> | null;
}

/** A header kept without its value, whose value the endpoint does not have for this origin. */
export class HeaderValueMissing extends Data.TaggedError("HeaderValueMissing")<{ readonly name: string }> {}

/**
 * Endpoints' signing secrets and header values, sealed with the social
 * accounts' token keyring (`TokenCipher`, `PEAL_TOKEN_KEYS`) and kept in
 * {@link SecretRows}, out of every event:
 *
 * - a secret is bound to `webhook:<endpointId>`: moved to another endpoint,
 *   it does not open;
 * - a header value to `webhook:<endpointId>:header:<lower-cased name>:<origin>`:
 *   it opens only for the origin it was sealed for.
 *
 * The issuer draws and seals before it sends a command, records what the
 * endpoint now holds once the command went through, and abandons what it
 * drew when the command was refused. What is never recorded is swept a
 * quarter of an hour later, at the next draw.
 */
export class WebhookVault extends Context.Service<
  WebhookVault,
  {
    /** Draws a secret for the endpoint and seals it: the secret is shown once, its handle sent with the command. */
    readonly issueSecret: (
      endpointId: EndpointId,
    ) => Effect.Effect<{ readonly secretId: SecretId; readonly secret: Redacted.Redacted<string> }>;
    /** Seals a set of header values for the origin; a value not given is copied from the endpoint's set when its origin is the same. */
    readonly sealHeaders: (
      endpointId: EndpointId,
      origin: string,
      headers: ReadonlyArray<KeptHeader>,
    ) => Effect.Effect<HeaderSetId, HeaderValueMissing>;
    /** The HMAC-SHA256 of `content` under each secret, in base64. */
    readonly macs: (
      endpointId: EndpointId,
      secretIds: ReadonlyArray<SecretId>,
      content: string,
    ) => Effect.Effect<ReadonlyArray<string>, NotConfigured>;
    /** A set's values, opened for the origin they go to. */
    readonly openHeaders: (
      endpointId: EndpointId,
      setId: HeaderSetId,
      origin: string,
    ) => Effect.Effect<ReadonlyArray<{ readonly name: string; readonly value: string }>, NotConfigured>;
    readonly record: (endpointId: EndpointId, keep: Keep) => Effect.Effect<void>;
    /** The newest secret the endpoint recorded, which a rotation keeps as its previous one. */
    readonly latestSecret: (endpointId: EndpointId) => Effect.Effect<Option.Option<SecretId>>;
    readonly abandon: (drawn: { readonly secretIds: ReadonlyArray<string>; readonly setIds: ReadonlyArray<string> }) => Effect.Effect<void>;
    readonly discard: (endpointId: EndpointId) => Effect.Effect<void>;
  }
>()("Peal/Webhooks/WebhookVault") {}

const secretContext = (endpointId: string) => `webhook:${endpointId}`;
// A name is an HTTP token, so it holds no colon.
const headerContext = (endpointId: string, name: string, origin: string) =>
  `webhook:${endpointId}:header:${name.toLowerCase()}:${origin}`;

const encoder = new TextEncoder();

// The HMAC key a secret holds: the bytes after its prefix.
const keyOf = (secret: string) =>
  Effect.promise(() =>
    crypto.subtle.importKey(
      "raw",
      new Uint8Array(Buffer.from(secret.slice(secretPrefix.length), "base64")),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    ),
  );

const notConfigured = () => Effect.fail(new NotConfigured());

export const WebhookVaultLive = Layer.effect(
  WebhookVault,
  Effect.gen(function* () {
    const rows = yield* SecretRows;
    const cipher = yield* TokenCipher;
    const sweep = Effect.sync(() => new Date(Date.now() - Duration.toMillis(unrecordedFor))).pipe(Effect.flatMap(rows.sweep));

    const openSecret = (endpointId: EndpointId, secretId: SecretId) =>
      rows.secret(secretId).pipe(
        Effect.flatMap(
          Option.match({
            onNone: notConfigured,
            onSome: (row) =>
              row.endpointId === endpointId
                ? cipher.open(row.sealed, secretContext(endpointId)).pipe(Effect.catch(notConfigured))
                : notConfigured(),
          }),
        ),
      );

    return WebhookVault.of({
      issueSecret: (endpointId) =>
        Effect.gen(function* () {
          yield* sweep;
          const secret = `${secretPrefix}${Buffer.from(crypto.getRandomValues(new Uint8Array(secretBytes))).toString("base64")}`;
          const secretId = SecretId.make(crypto.randomUUID());
          yield* rows.putSecret({
            secretId,
            endpointId,
            sealed: yield* cipher.seal(secret, secretContext(endpointId)),
            keyId: cipher.keyId,
            recorded: false,
            createdAt: new Date(),
          });
          return { secretId, secret: Redacted.make(secret) };
        }),
      sealHeaders: (endpointId, origin, headers) =>
        Effect.gen(function* () {
          yield* sweep;
          const current = yield* rows.currentSet(endpointId);
          const setId = HeaderSetId.make(crypto.randomUUID());
          const createdAt = new Date();
          const sealed = yield* Effect.forEach(headers, (header, position) =>
            Effect.gen(function* () {
              const value: string =
                header.value !== null
                  ? Redacted.value(header.value)
                  : yield* Option.match(
                      Option.fromUndefinedOr(
                        current.find((row) => row.name.toLowerCase() === header.name.toLowerCase() && row.origin === origin),
                      ),
                      {
                        onNone: () => Effect.fail(new HeaderValueMissing({ name: header.name })),
                        onSome: (row) =>
                          cipher
                            .open(row.sealed, headerContext(endpointId, row.name, row.origin))
                            .pipe(Effect.catch(() => Effect.fail(new HeaderValueMissing({ name: header.name })))),
                      },
                    );
              return {
                setId,
                position,
                endpointId,
                name: header.name,
                origin,
                sealed: yield* cipher.seal(value, headerContext(endpointId, header.name, origin)),
                keyId: cipher.keyId,
                recorded: false,
                createdAt,
              };
            }),
          );
          yield* rows.putHeaders(sealed);
          return setId;
        }),
      macs: (endpointId, secretIds, content) =>
        Effect.forEach(secretIds, (secretId) =>
          Effect.gen(function* () {
            const key = yield* keyOf(yield* openSecret(endpointId, secretId));
            const tag = yield* Effect.promise(() => crypto.subtle.sign("HMAC", key, encoder.encode(content)));
            return Buffer.from(tag).toString("base64");
          }),
        ),
      openHeaders: (endpointId, setId, origin) =>
        rows.headers(setId).pipe(
          // A set the endpoint names always holds a value: none left is a set swept or discarded.
          Effect.flatMap((values) =>
            values.length === 0 ? notConfigured() : Effect.forEach(values, (row) =>
              row.endpointId === endpointId && row.origin === origin
                ? cipher.open(row.sealed, headerContext(endpointId, row.name, origin)).pipe(
                    Effect.map((value) => ({ name: row.name, value })),
                    Effect.catch(notConfigured),
                  )
                : notConfigured(),
            ),
          ),
        ),
      record: rows.record,
      latestSecret: (endpointId) =>
        rows
          .secretsOf(endpointId)
          .pipe(
            Effect.map((secrets) =>
              Option.map(Option.fromUndefinedOr(secrets.filter((row) => row.recorded).at(-1)), (row) => SecretId.make(row.secretId)),
            ),
          ),
      abandon: rows.abandon,
      discard: rows.discard,
    });
  }),
);
