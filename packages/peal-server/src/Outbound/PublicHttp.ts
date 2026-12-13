import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { OutboundGuard, OutboundGuardLive } from "./OutboundGuard.ts";
import type { OutboundRefused } from "./OutboundRefused.ts";
import { SystemDns } from "./SystemDns.ts";
import {
  type Answer,
  type Method,
  NodeTransport,
  type StreamedBody,
  Transport,
  type TransportFailed,
} from "./Transport.ts";

/** No answer came in the time allowed, the check of the address included. */
export class OutboundTimedOut extends Schema.TaggedError<
  OutboundTimedOut,
  { readonly brand: unique symbol }
>()("OutboundTimedOut", {}) {}

/** One request to an address someone chose. */
export interface PublicRequest {
  readonly url: URL;
  readonly method: Method;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array | null;
  /** A large body streamed in place of `body` (`Transport`'s `StreamedBody`): a platform's upload. */
  readonly stream?: StreamedBody;
  /** The most of the answer read: a megabyte for a receiver's answer, two for a feed. */
  readonly maxBytes: number;
  /** For the whole exchange: the check of the address, the request and reading the answer. */
  readonly timeout: Duration.Input;
}

/**
 * The HTTP client for hosts people chose, which webhooks' receivers and
 * feeds' reads share: before every request the address is checked by the
 * {@link OutboundGuard} and the request goes to the address that was
 * checked; no redirect is followed (a caller that follows one sends a new
 * request, checked again); the answer is read up to `maxBytes`; the whole
 * exchange has `timeout`; no trace context or header but those given is
 * sent; and its spans are off, since the address may hold a secret. It
 * never logs the address, the body, the headers or the answer.
 */
export class PublicHttp extends Context.Service<
  PublicHttp,
  {
    readonly send: (
      request: PublicRequest,
    ) => Effect.Effect<Answer, OutboundRefused | TransportFailed | OutboundTimedOut>;
  }
>()("Peal/Outbound/PublicHttp") {}

/** The client over the guard and the transport it is given. */
export const PublicHttpOver = Layer.effect(
  PublicHttp,
  Effect.gen(function* () {
    const guard = yield* OutboundGuard;
    const transport = yield* Transport;

    return PublicHttp.of({
      send: ({ url, method, headers, body, stream, maxBytes, timeout }) =>
        guard.check(url).pipe(
          Effect.flatMap((destination) =>
            transport.exchange({
              destination,
              method,
              headers,
              body,
              maxBytes,
              ...(stream === undefined ? {} : { stream }),
            }),
          ),
          Effect.timeoutOrElse({
            duration: timeout,
            orElse: () => Effect.fail(new OutboundTimedOut()),
          }),
          Effect.withTracerEnabled(false),
        ),
    });
  }),
);

/**
 * The client as the server runs it: the guard from `PEAL_OUTBOUND_ALLOWED_HOSTS`
 * and `PUBLIC_URL`, the system's resolver, HTTPS on the default port.
 */
export const PublicHttpLive = PublicHttpOver.pipe(
  Layer.provideMerge(OutboundGuardLive),
  Layer.provide(Layer.merge(SystemDns, NodeTransport)),
);
