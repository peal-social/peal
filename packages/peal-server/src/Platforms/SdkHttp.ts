import * as ResponseValidation from "@distilled.cloud/core/response-validation";
import type * as Retries from "@distilled.cloud/core/retry";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Method } from "../Outbound/Transport.ts";
import { AnswerParseError } from "./AnswerParseError.ts";
import { type NoAnswer, PlatformHttp, type Upload } from "./PlatformHttp.ts";
import { Redirected } from "./Redirected.ts";

// A platform's SDK (`@distilled.cloud/<platform>`) takes Effect's
// `HttpClient` from its context, its own `Credentials` service and its own
// `Retry` service. This is the one way an adapter gives them: every request
// goes through `PlatformHttp` (the outbound guard checks the address, the
// answer is cut at its limit), no redirect is followed (the transport
// follows none, and a 3xx fails the call here, `Redirected`, before the
// SDK could follow it or read it as a success: never another request),
// no span is opened and no trace header leaves, the SDK never retries, and
// why no answer came back travels in the transport error's cause, so the
// adapter still tells a request that never left (`unsent`) from one that
// may have landed (`lost`).

/** How much a call may send and read, and how long it waits: per call, an upload raises them. */
export interface Limits {
  /** The most of the answer read. */
  readonly maxBytes: number;
  /** For the whole exchange. */
  readonly timeout: Duration.Input;
  /** The most a streamed request body may hold once collected; above it nothing is sent. */
  readonly maxRequestBytes: number;
}

/** The limits of the calls below; 20 seconds and a megabyte of answer by default, as `PlatformHttp`. */
export const SdkLimits = Context.Reference<Limits>("Peal/Platforms/SdkLimits", {
  defaultValue: () => ({
    maxBytes: 1024 * 1024,
    timeout: Duration.seconds(20),
    maxRequestBytes: 64 * 1024 * 1024,
  }),
});

/**
 * A call whose answer the adapter reads only a few fields of: the SDK
 * builds and sends the request and maps the answer onto its own names,
 * but the answer is checked against `schema`, the adapter's own schema of
 * those fields, never against the SDK's whole output, which may be
 * stricter than what the platform sends. A 2xx not in that shape fails as
 * `AnswerParseError`, unreadable as an SDK's parse error is. Pipe it
 * before `withSdk`, whose checking it replaces for this call.
 */
export const answerAs =
  <T>(schema: Schema.Codec<T, unknown>) =>
  <A, E, R>(call: Effect.Effect<A, E, R>): Effect.Effect<T, E | AnswerParseError, R> =>
    call.pipe(
      Effect.provide(ResponseValidation.lenient),
      Effect.flatMap((answer) =>
        Schema.decodeUnknownEffect(schema)(answer).pipe(
          Effect.mapError(() => AnswerParseError.make()),
        ),
      ),
    );

/** Runs `call` with these limits in place of the ones in force (an upload: a longer time, a bigger answer). */
export const withLimits =
  (limits: Partial<Limits>) =>
  <A, E, R>(call: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.updateService(call, SdkLimits, (current) => ({ ...current, ...limits }));

const methods: ReadonlySet<string> = new Set<Method>(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const isMethod = (method: string): method is Method => methods.has(method);

// Trace context never leaves for a platform: an address may hold a secret,
// and Peal sends no trace of its own. Whatever an SDK or the client added.
const traceHeaders: ReadonlySet<string> = new Set([
  "traceparent",
  "tracestate",
  "b3",
  "baggage",
  "x-amzn-trace-id",
]);
const isTraceHeader = (name: string) => {
  const lower = name.toLowerCase();
  return traceHeaders.has(lower) || lower.startsWith("x-b3-");
};

const encoder = new TextEncoder();

/** Bodies whose status says there is none: a `Response` refuses one. */
const bodiless: ReadonlySet<number> = new Set([101, 103, 204, 205, 304]);

interface Encoded {
  readonly bytes: Uint8Array | null;
  readonly contentType: string | undefined;
  /** A streamed body of known length, sent as it is read, never collected. */
  readonly stream?: Upload<HttpClientError.HttpClientError>;
}

const notEncoded = (request: HttpClientRequest.HttpClientRequest, description: string) =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.EncodeError({ request, description }),
  });

/** A streamed body, collected up to `cap` bytes; above it, nothing is sent. */
const collected = (
  request: HttpClientRequest.HttpClientRequest,
  stream: Stream.Stream<Uint8Array, unknown>,
  cap: number,
) =>
  Effect.suspend(() => {
    const chunks: Array<Uint8Array> = [];
    let size = 0;
    return stream.pipe(
      Stream.runForEach((chunk) => {
        size += chunk.byteLength;
        if (size > cap) return Effect.fail(notEncoded(request, "body over its limit"));
        chunks.push(chunk);
        return Effect.void;
      }),
      Effect.mapBoth({
        onFailure: (error) =>
          error instanceof HttpClientError.HttpClientError
            ? error
            : notEncoded(request, "body unreadable"),
        onSuccess: () => {
          const bytes = new Uint8Array(size);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
          }
          return bytes;
        },
      }),
    );
  });

/** The request's body as bytes and its content type, as `PlatformHttp` sends them. */
const encode = (
  request: HttpClientRequest.HttpClientRequest,
  cap: number,
): Effect.Effect<Encoded, HttpClientError.HttpClientError> =>
  Match.value(request.body).pipe(
    Match.withReturnType<Effect.Effect<Encoded, HttpClientError.HttpClientError>>(),
    Match.tagsExhaustive({
      Empty: () => Effect.succeed({ bytes: null, contentType: undefined }),
      Uint8Array: (body) => Effect.succeed({ bytes: body.body, contentType: body.contentType }),
      Raw: (body) => {
        const raw: unknown = body.body;
        if (raw instanceof Uint8Array)
          return Effect.succeed({ bytes: raw, contentType: body.contentType });
        if (Predicate.isString(raw))
          return Effect.succeed({ bytes: encoder.encode(raw), contentType: body.contentType });
        if (raw instanceof ArrayBuffer)
          return Effect.succeed({ bytes: new Uint8Array(raw), contentType: body.contentType });
        if (raw instanceof Blob) {
          return Effect.tryPromise({
            try: () => raw.arrayBuffer(),
            catch: () => notEncoded(request, "body unreadable"),
          }).pipe(
            Effect.map((buffer) => ({
              bytes: new Uint8Array(buffer),
              contentType: body.contentType ?? (raw.type || undefined),
            })),
          );
        }
        return Effect.fail(notEncoded(request, "body not sent to a platform"));
      },
      FormData: (body) => {
        // The platform's multipart body, its boundary in the content type, as a browser would send it.
        // Read the content-type header before consuming the body so runtimes that clear headers on
        // body consumption (Bun) preserve the exact multipart boundary.
        const encoded = new Response(body.formData);
        const contentType = encoded.headers.get("content-type") ?? undefined;
        return Effect.tryPromise({
          try: () => encoded.arrayBuffer(),
          catch: () => notEncoded(request, "form unreadable"),
        }).pipe(
          Effect.map((buffer) => ({
            bytes: new Uint8Array(buffer),
            contentType,
          })),
        );
      },
      Stream: (body) =>
        // A length said up front: streamed as the SDK reads it. Else collected, up to the cap.
        body.contentLength !== undefined
          ? Effect.succeed({
              bytes: null,
              contentType: body.contentType,
              stream: {
                length: body.contentLength,
                chunks: body.stream.pipe(
                  Stream.mapError(() => notEncoded(request, "body unreadable")),
                ),
              },
            })
          : collected(request, body.stream, cap).pipe(
              Effect.map((bytes) => ({ bytes, contentType: body.contentType })),
            ),
    }),
  );

/** A resumable upload's "resume incomplete": a 308 without a `location` (names are lower case), so not a redirect. */
const isResumeIncomplete = (answer: {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
}): boolean => answer.status === 308 && !("location" in answer.headers);

/** The client an SDK is given: over `PlatformHttp`, with the limits in force (`SdkLimits`). */
const sdkClient = Effect.map(Effect.service(PlatformHttp), (http) =>
  HttpClient.make((request, url) =>
    Effect.gen(function* () {
      if (!isMethod(request.method))
        return yield* notEncoded(request, "method not sent to a platform");
      const limits = yield* SdkLimits;
      const { bytes, contentType, stream } = yield* encode(request, limits.maxRequestBytes);
      const headers: Record<string, string> = {};
      if (contentType !== undefined && (bytes !== null || stream !== undefined))
        headers["content-type"] = contentType;
      for (const [name, value] of Object.entries(request.headers)) {
        if (!isTraceHeader(name)) headers[name] = value;
      }
      const answer = yield* http
        .send({
          url,
          method: request.method,
          headers,
          body: bytes,
          ...(stream === undefined ? {} : { stream }),
          maxBytes: limits.maxBytes,
          timeout: limits.timeout,
        })
        .pipe(
          Effect.mapError((failed) =>
            failed instanceof HttpClientError.HttpClientError
              ? failed
              : new HttpClientError.HttpClientError({
                  reason: new HttpClientError.TransportError({ request, cause: failed }),
                }),
          ),
        );
      // A redirect is never followed, and the SDK would read a 3xx it does not follow as a success: the call fails.
      // A 308 that names no address is no redirect but a resumable upload's "resume incomplete"
      // (Google's), whose `Range` the SDK reads to send the next part.
      if (
        answer.status >= 300 &&
        answer.status < 400 &&
        answer.status !== 304 &&
        !isResumeIncomplete(answer)
      ) {
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            request,
            cause: Redirected.make({ status: answer.status }),
          }),
        });
      }

      return HttpClientResponse.fromWeb(
        request,
        new Response(bodiless.has(answer.status) ? null : new Uint8Array(answer.body), {
          status: answer.status,
          headers: answer.headers,
        }),
      );
    }),
  ),
);

/** Effect's `HttpClient` over `PlatformHttp`: what every platform SDK is given, never a plain fetch client. */
export const SdkHttp: Layer.Layer<HttpClient.HttpClient, never, PlatformHttp> = Layer.effect(
  HttpClient.HttpClient,
  sdkClient,
);

const NoAnswerSchema = Schema.TaggedStruct("NoAnswer", {
  sent: Schema.Literals(["unsent", "lost"]),
  reason: Schema.NullOr(
    Schema.Literals(["notHttps", "notPublic", "ownServer", "unknownHost", "lookupFailed"]),
  ),
});
const noAnswerIn = Schema.decodeUnknownOption(NoAnswerSchema);

/** The redirect an SDK call failed on, if that is how it failed. */
export const redirectOf = (cause: unknown): Redirected | undefined =>
  cause instanceof HttpClientError.HttpClientError &&
  cause.reason._tag === "TransportError" &&
  Schema.is(Redirected)(cause.reason.cause)
    ? cause.reason.cause
    : undefined;

/**
 * Why an SDK's request got no answer, when `SdkHttp` is what failed: the
 * `NoAnswer` in the transport error's cause. Undefined for anything else
 * (an answer the SDK refused, a request it could not make).
 */
export const noAnswerOf = (cause: unknown): NoAnswer | undefined => {
  if (!(cause instanceof HttpClientError.HttpClientError) || cause.reason._tag !== "TransportError")
    return undefined;
  return Option.getOrUndefined(noAnswerIn(cause.reason.cause));
};

/** The two services of one SDK that a call is made with: its credentials and its retry policy. */
export interface Sdk<CredentialsId, Config, CredentialsError, RetryId> {
  readonly credentials: Context.Key<CredentialsId, Effect.Effect<Config, CredentialsError>>;
  readonly retry: Context.Key<RetryId, Retries.Policy>;
}

/** No retry at all: sending again is the adapter's decision (`resume`), never the SDK's. */
const none: Retries.Policy = { while: () => false };

/**
 * Runs one SDK call as Peal calls platforms: on {@link SdkHttp}, with the
 * SDK's `Credentials` given `config` (the grant's token, the account's
 * server; never the SDK's own sign-in or environment layers), the SDK's
 * retry policy set to none (its default sends again a write whose answer
 * was lost), each answer checked against the documented shape
 * (`additionalProperties`: a 2xx in another shape fails as the SDK's parse
 * error), and the tracer off (no operation span, no trace header).
 *
 * ```ts
 * import { Credentials } from "@distilled.cloud/x/Credentials";
 * import { Retry } from "@distilled.cloud/x/Retry";
 * const onX = (token: string) => withSdk({ credentials: Credentials, retry: Retry }, { bearerToken: Redacted.make(token), baseUrl });
 * createPosts({ text }).pipe(onX(grant.secret.accessToken), withLimits({ timeout: "2 minutes" }));
 * ```
 */
export const withSdk =
  <CredentialsId, Config, CredentialsError, RetryId>(
    sdk: Sdk<CredentialsId, Config, CredentialsError, RetryId>,
    config: Config,
  ) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(
      Effect.provideService(sdk.credentials, Effect.succeed(config)),
      Effect.provideService(sdk.retry, none),
      Effect.provide(ResponseValidation.additionalProperties),
      Effect.provideServiceEffect(HttpClient.HttpClient, sdkClient),
      Effect.withTracerEnabled(false),
    );
