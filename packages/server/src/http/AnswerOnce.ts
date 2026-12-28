import * as Effect from "effect/Effect";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { decryptSecret, encryptSecret } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { sha256Hex } from "../db/OperationalStore.ts";
import type { IdempotencyLookupResult, PlatformStoreShape } from "../db/PlatformStore.ts";
import { makeMemoryPlatformStore, PlatformStore } from "../db/PlatformStore.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { orUnavailableResponse } from "./HttpHelpers.ts";

type Answer = HttpServerResponse.HttpServerResponse;

/** How long a second request waits for the first one before it is told to come back. */
const FIRST_ANSWER_WAIT = Schedule.spaced("100 millis").pipe(Schedule.upTo({ times: 100 }));

const StoredAnswerJson = Schema.fromJsonString(
  Schema.Struct({
    body: Schema.String,
    headers: Schema.Record(Schema.String, Schema.String),
    status: Schema.Int,
  }),
);

const PayloadJson = Schema.fromJsonString(Schema.Unknown);

const utf8Decoder = new TextDecoder();

const KEY_REUSED = HttpServerResponse.jsonUnsafe(
  { error: "This Idempotency-Key was already used for a different request." },
  { status: 409 },
);

const STILL_WORKING = HttpServerResponse.jsonUnsafe(
  { error: "Peal is still working on this request. Try again in a moment." },
  { status: 409 },
);

const ANSWER_LOST = HttpServerResponse.jsonUnsafe(
  { error: "This request went through already. Reload the page to see the result." },
  { status: 409 },
);

const textOf = ({ body }: Answer): string =>
  body._tag === "Uint8Array" ? utf8Decoder.decode(body.body) : "";

const isDone = (response: Answer): boolean => response.status < 400;

export interface SentRequest {
  /** Who sent it. One person's key never answers another's. */
  readonly caller: string;
  /** What the request asks for, besides its address. */
  readonly payload?: Schema.Top["Type"];
  readonly request: HttpServerRequest.HttpServerRequest;
  /** The workspace whose erasure forgets the answer, or the caller for a request without one. */
  readonly scope: string;
}

/**
 * Runs `answer` once for the `Idempotency-Key` of a request, however often the request arrives. The
 * others wait for the first and get its answer, so a double click makes one key and both clicks show
 * it. Call this after the caller was let in: whoever has lost access gets no earlier answer.
 *
 * Answers can hold secrets that are shown once, so they are stored encrypted, for 24 hours. One that
 * failed is forgotten, and the same key can try again. Without the header, `answer` just runs.
 */
export type AnswerOnce = <R>(
  sent: SentRequest,
  answer: Effect.Effect<Answer, Answer, R>,
) => Effect.Effect<Answer, Answer, R>;

const sealAnswer = (encryptionKey: Redacted.Redacted<string>, response: Answer) =>
  Schema.encodeEffect(StoredAnswerJson)({
    body: textOf(response),
    headers: { ...response.headers },
    status: response.status,
  }).pipe(Effect.flatMap((json) => encryptSecret(Redacted.value(encryptionKey), json)));

const openAnswer = (encryptionKey: Redacted.Redacted<string>, sealed: string) =>
  decryptSecret(Redacted.value(encryptionKey), sealed).pipe(
    Effect.flatMap(Schema.decodeEffect(StoredAnswerJson)),
    Effect.map(({ body, headers, status }) =>
      HttpServerResponse.text(body, {
        contentType: headers["content-type"] ?? "application/json",
        headers,
        status,
      }),
    ),
    Effect.orElseSucceed(() => ANSWER_LOST),
  );

const reserve = (
  store: PlatformStoreShape,
  reservation: Parameters<PlatformStoreShape["reserveIdempotencyKey"]>[0],
): Effect.Effect<IdempotencyLookupResult, Answer> =>
  store.reserveIdempotencyKey(reservation).pipe(
    Effect.repeat({
      schedule: FIRST_ANSWER_WAIT,
      while: ({ kind }) => kind === "in_flight",
    }),
    orUnavailableResponse("Peal couldn't start on this request. Try again in a moment."),
  );

export const makeAnswerOnce: Effect.Effect<AnswerOnce, never, ServerConfig> = Effect.gen(
  function* () {
    const { encryptionKey } = yield* ServerConfig;
    const maybeStore = yield* Effect.serviceOption(PlatformStore);
    const store = Option.isSome(maybeStore) ? maybeStore.value : yield* makeMemoryPlatformStore;

    return (sent, answer) =>
      Effect.gen(function* () {
        const { caller, payload = null, request, scope } = sent;
        const chosenKey = request.headers["idempotency-key"]?.trim() ?? "";
        if (chosenKey.length === 0) {
          return yield* answer;
        }

        const slot = {
          key: yield* sha256Hex(compositeKey(caller, chosenKey)),
          method: request.method,
          path: new URL(request.url, "http://localhost").pathname,
          workspaceId: scope,
        };
        const requestHash = yield* Schema.encodeUnknownEffect(PayloadJson)(payload).pipe(
          Effect.orElseSucceed(() => ""),
          // Keyed, because a payload can hold a password and its digest is stored.
          Effect.map((json) => compositeKey(Redacted.value(encryptionKey), json)),
          Effect.flatMap(sha256Hex),
        );
        const reservation = yield* reserve(store, { ...slot, requestHash });

        if (reservation.kind === "conflict") {
          return KEY_REUSED;
        }
        if (reservation.kind === "in_flight") {
          return STILL_WORKING;
        }
        if (reservation.kind === "replay") {
          return yield* openAnswer(encryptionKey, reservation.responseJson);
        }

        // Finishes when the sender leaves too. Otherwise what was made has no answer to give, and
        // sending the request again would make another.
        return yield* answer.pipe(
          Effect.onError(() => store.releaseIdempotencyKey(slot).pipe(Effect.ignore)),
          Effect.tap((response) =>
            isDone(response)
              ? sealAnswer(encryptionKey, response).pipe(
                  Effect.flatMap((responseJson) =>
                    store.storeIdempotencyResponse({
                      ...slot,
                      requestHash,
                      responseJson,
                      statusCode: response.status,
                    }),
                  ),
                  Effect.ignore,
                )
              : store.releaseIdempotencyKey(slot).pipe(Effect.ignore),
          ),
          Effect.uninterruptible,
        );
      });
  },
);
