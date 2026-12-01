import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import type { Method } from "../Outbound/Transport.ts";
import { type NoAnswer, PlatformHttp } from "./PlatformHttp.ts";

// A platform's SDK (`@distilled.cloud/<platform>`) takes Effect's
// `HttpClient` from its context. This is the one it is given: every request
// goes through `PlatformHttp`, so the address is checked by the outbound
// guard, no redirect is followed, the answer is cut at its limit, and no
// span or trace header is made for it. Why no answer came back travels in
// the transport error's cause, so the adapter still tells a request that
// never left (`unsent`) from one that may have landed (`lost`).

const methods: ReadonlySet<string> = new Set<Method>(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const isMethod = (method: string): method is Method => methods.has(method);

const encoder = new TextEncoder();

/** The request's body as bytes, or none for a body this client does not send (a form, a stream). */
const bytesOf = (body: HttpClientRequest.HttpClientRequest["body"]): Option.Option<Uint8Array | null> => {
  switch (body._tag) {
    case "Empty":
      return Option.some(null);
    case "Uint8Array":
      return Option.some(body.body);
    case "Raw":
      return body.body instanceof Uint8Array
        ? Option.some(body.body)
        : typeof body.body === "string"
          ? Option.some(encoder.encode(body.body))
          : Option.none();
    default:
      return Option.none();
  }
};

const contentTypeOf = (body: HttpClientRequest.HttpClientRequest["body"]): string | undefined =>
  body._tag === "Uint8Array" || body._tag === "Raw" ? body.contentType : undefined;

/** How much of an answer a client reads, and how long it waits. */
export interface ClientLimits {
  readonly maxBytes?: number;
  readonly timeout?: Duration.Input;
}

/** The `HttpClient` an SDK is given: over `PlatformHttp`, with these limits. */
export const platformClient = (limits: ClientLimits = {}) =>
  Effect.map(Effect.service(PlatformHttp), (http) =>
    HttpClient.make((request, url) => {
      const body = bytesOf(request.body);
      if (!isMethod(request.method) || Option.isNone(body)) {
        return Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.EncodeError({ request, description: "not sent to a platform" }),
          }),
        );
      }
      const contentType = contentTypeOf(request.body);
      const headers: Record<string, string> = {
        ...(contentType === undefined || body.value === null ? {} : { "content-type": contentType }),
        ...request.headers,
      };
      return http
        .send({
          url,
          method: request.method,
          headers,
          body: body.value,
          ...(limits.maxBytes === undefined ? {} : { maxBytes: limits.maxBytes }),
          ...(limits.timeout === undefined ? {} : { timeout: limits.timeout }),
        })
        .pipe(
          Effect.map((answer) =>
            HttpClientResponse.fromWeb(
              request,
              new Response(answer.status === 204 || answer.status === 304 ? null : new Uint8Array(answer.body), {
                status: answer.status,
                headers: answer.headers,
              }),
            ),
          ),
          Effect.mapError(
            (noAnswer) =>
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({ request, cause: noAnswer }),
              }),
          ),
        );
    }),
  );

/**
 * Runs an SDK's call on the platform client, with no span and no trace
 * header (the client's and the SDK's own are both off while the tracer is),
 * and no retry of the SDK's: whether a call may be sent again is the
 * adapter's and the journal's decision, never the SDK's.
 */
export const onPlatform =
  (limits: ClientLimits = {}) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    Effect.flatMap(platformClient(limits), (client) =>
      call.pipe(Effect.provideService(HttpClient.HttpClient, client), Effect.withTracerEnabled(false)),
    );

/** Why an SDK's request got no answer, when the platform client is what failed. */
export const noAnswerOf = (error: HttpClientError.HttpClientError): NoAnswer => {
  const cause = error.reason._tag === "TransportError" ? error.reason.cause : undefined;
  return typeof cause === "object" && cause !== null && "_tag" in cause && cause._tag === "NoAnswer"
    ? (cause as NoAnswer)
    : // Anything else failed before a request was made: nothing left.
      { _tag: "NoAnswer", sent: error.reason._tag === "TransportError" ? "lost" : "unsent", reason: null };
};
