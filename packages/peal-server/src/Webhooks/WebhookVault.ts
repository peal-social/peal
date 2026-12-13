import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { HeaderSetId } from "peal-domain-webhooks/Endpoint/Headers";
import type { Holdings } from "peal-domain-webhooks/Endpoint/ReadHoldings.command";
import { SecretId } from "peal-domain-webhooks/Endpoint/Secret";
import { NotConfigured } from "peal-domain-webhooks/Receivers.external";
import { randomUuid } from "../RandomIds.ts";
import { TokenCipher } from "../SocialAccounts/TokenCipher.ts";
import { type Keep, SecretRows } from "./SecretRows.ts";

/** What every secret starts with, so it is told from other keys (the Standard Webhooks specification's prefix). */
export const secretPrefix = "whsec_";

/** How many random bytes a secret holds: the specification asks 24 to 64. */
export const secretBytes = 32;

/** How long a secret or a header set drawn for a command waits before the vault asks the model whether the endpoint holds it. */
export const unrecordedFor = Duration.minutes(15);

/** A header a change keeps without giving its value again: the value is copied from the endpoint's set, for the same origin only. */
export interface KeptHeader {
  readonly name: string;
  readonly value: Redacted.Redacted<string> | null;
}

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
 * endpoint holds once the command went through, and abandons what it drew
 * when the model refused the command. What a command of unknown outcome
 * drew stays drawn until the model says whether the endpoint holds it
 * (`reconcile`, with what `ReadHoldings` answers): nothing drawn is ever
 * deleted without asking the model.
 */
export class WebhookVault extends Context.Service<
  WebhookVault,
  {
    /** Draws a secret for the endpoint and seals it: the secret is shown once, its handle sent with the command. */
    readonly issueSecret: (
      endpointId: EndpointId,
    ) => Effect.Effect<{ readonly secretId: SecretId; readonly secret: Redacted.Redacted<string> }>;
    /**
     * Seals a set of header values for the origin; a value not given is
     * copied from the set the endpoint holds (`from`, as the model names
     * it) when it was sealed for the same origin. A value it cannot copy is
     * left out of the set and named in `missing`, which the command says,
     * so the model refuses the change.
     */
    readonly sealHeaders: (
      endpointId: EndpointId,
      origin: string,
      headers: ReadonlyArray<KeptHeader>,
      from: HeaderSetId | null,
    ) => Effect.Effect<{ readonly setId: HeaderSetId; readonly missing: ReadonlyArray<string> }>;
    /**
     * The HMAC-SHA256 of `content` under each secret, in base64, current
     * one first. A retiring secret the vault no longer holds is left out;
     * only the current one missing is `NotConfigured`.
     */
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
    ) => Effect.Effect<
      ReadonlyArray<{ readonly name: string; readonly value: string }>,
      NotConfigured
    >;
    /** Records what the endpoint holds at `version`, as {@link SecretRows} `record` says. */
    readonly record: (endpointId: EndpointId, keep: Keep, version: number) => Effect.Effect<void>;
    /**
     * Settles the endpoint's rows with what the model says it holds at
     * `version`: what it holds is recorded, what it replaced deleted, and
     * what was drawn before `before` and that it does not hold dropped. A
     * deleted endpoint's rows all go.
     */
    readonly reconcile: (
      endpointId: EndpointId,
      holdings: Holdings,
      version: number,
      before: Date,
    ) => Effect.Effect<void>;
    /** Up to `limit` endpoints with rows drawn before `before` and not yet settled. */
    readonly unsettled: (before: Date, limit: number) => Effect.Effect<ReadonlyArray<string>>;
    readonly abandon: (drawn: {
      readonly secretIds: ReadonlyArray<string>;
      readonly setIds: ReadonlyArray<string>;
    }) => Effect.Effect<void>;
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

const notConfigured = () => Effect.fail(NotConfigured.make());

export const WebhookVaultLive = Layer.effect(
  WebhookVault,
  Effect.gen(function* () {
    const rows = yield* SecretRows;
    const cipher = yield* TokenCipher;

    const openSecret = (endpointId: EndpointId, secretId: SecretId) =>
      rows.secret(secretId).pipe(
        Effect.flatMap(
          Option.match({
            onNone: notConfigured,
            onSome: (row) =>
              row.endpointId === endpointId
                ? cipher
                    .open(row.sealed, secretContext(endpointId))
                    .pipe(Effect.catch(notConfigured))
                : notConfigured(),
          }),
        ),
      );

    return WebhookVault.of({
      issueSecret: (endpointId) =>
        Effect.gen(function* () {
          const secret = `${secretPrefix}${Buffer.from(SecureRandom.randomBytesUnsafe(secretBytes)).toString("base64")}`;
          const rawSecretId = yield* randomUuid;
          const secretId = SecretId.make(rawSecretId);
          yield* rows.putSecret({
            secretId,
            endpointId,
            sealed: yield* cipher.seal(secret, secretContext(endpointId)),
            keyId: cipher.keyId,
            recorded: false,
            version: null,
            createdAt: yield* DateTime.nowAsDate,
          });

          return { secretId, secret: Redacted.make(secret) };
        }),
      sealHeaders: (endpointId, origin, headers, from) =>
        Effect.gen(function* () {
          // The set the model says the endpoint holds, whether its command was recorded yet or not.
          const current = (from === null ? [] : yield* rows.headers(from)).filter(
            (row) => row.endpointId === endpointId,
          );
          const rawSetId = yield* randomUuid;
          const setId = HeaderSetId.make(rawSetId);
          const createdAt = yield* DateTime.nowAsDate;
          const copied = (name: string) =>
            Option.match(
              Option.fromUndefinedOr(
                current.find(
                  (row) => row.name.toLowerCase() === name.toLowerCase() && row.origin === origin,
                ),
              ),
              {
                onNone: () => Effect.succeed(Option.none<string>()),
                onSome: (row) =>
                  cipher.open(row.sealed, headerContext(endpointId, row.name, row.origin)).pipe(
                    Effect.asSome,
                    Effect.orElseSucceed(() => Option.none<string>()),
                  ),
              },
            );
          const values = yield* Effect.forEach(
            headers,
            (header) =>
              header.value === null
                ? copied(header.name).pipe(Effect.map((value) => ({ name: header.name, value })))
                : Effect.succeed({
                    name: header.name,
                    value: header.value.pipe(Redacted.value, Option.some),
                  }),
            { concurrency: 1 },
          );
          const sealed = yield* Effect.forEach(
            values.flatMap(({ name, value }) =>
              Option.isSome(value) ? [{ name, value: value.value }] : [],
            ),
            ({ name, value }, position) =>
              cipher.seal(value, headerContext(endpointId, name, origin)).pipe(
                Effect.map((sealedValue) => ({
                  setId,
                  position,
                  endpointId,
                  name,
                  origin,
                  sealed: sealedValue,
                  keyId: cipher.keyId,
                  recorded: false,
                  version: null,
                  createdAt,
                })),
              ),
            { concurrency: 1 },
          );
          yield* rows.putHeaders(sealed);

          return {
            setId,
            missing: values.filter(({ value }) => Option.isNone(value)).map(({ name }) => name),
          };
        }),
      macs: (endpointId, secretIds, content) =>
        Effect.forEach(
          secretIds,
          (secretId, position) =>
            openSecret(endpointId, secretId).pipe(
              Effect.flatMap(keyOf),
              Effect.flatMap((key) =>
                Effect.promise(() => crypto.subtle.sign("HMAC", key, encoder.encode(content))),
              ),
              Effect.map((tag) => Option.some(Buffer.from(tag).toString("base64"))),
              // A retiring secret lost signs no more; the current one is required.
              Effect.catchTag("NotConfigured", (error) =>
                position === 0 ? Effect.fail(error) : Effect.succeed(Option.none<string>()),
              ),
            ),
          { concurrency: 1 },
        ).pipe(Effect.map((tags) => tags.flatMap((tag) => Option.toArray(tag)))),
      openHeaders: (endpointId, setId, origin) =>
        rows.headers(setId).pipe(
          // A set the endpoint names always holds a value: none left is a set swept or discarded.
          Effect.flatMap((values) =>
            values.length === 0
              ? notConfigured()
              : Effect.forEach(
                  values,
                  (row) =>
                    row.endpointId === endpointId && row.origin === origin
                      ? cipher.open(row.sealed, headerContext(endpointId, row.name, origin)).pipe(
                          Effect.map((value) => ({ name: row.name, value })),
                          Effect.catch(notConfigured),
                        )
                      : notConfigured(),
                  { concurrency: 1 },
                ),
          ),
        ),
      record: rows.record,
      reconcile: (endpointId, holdings, version, before) =>
        holdings.state === "Deleted"
          ? rows.discard(endpointId)
          : rows
              .record(endpointId, { secretIds: holdings.secretIds, setId: holdings.setId }, version)
              .pipe(Effect.andThen(rows.dropUnrecorded(endpointId, before))),
      unsettled: rows.unsettled,
      abandon: rows.abandon,
      discard: rows.discard,
    });
  }),
);
