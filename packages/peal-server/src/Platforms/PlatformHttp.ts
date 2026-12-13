import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { classifyPlatformStatus, CurrentPlatform, recordPlatformHttp } from "../DomainMetrics.ts";
import { PublicHttp } from "../Outbound/PublicHttp.ts";
import { type Method, TransportFailed } from "../Outbound/Transport.ts";

/**
 * A body sent as it is read (a video, a form around one): `length` bytes,
 * one chunk in memory at a time. A chunk that fails (the file's store not
 * answering) ends the request before its body is whole, so the platform
 * received nothing it could act on, and `send` fails with that chunk's
 * error.
 */
export interface Upload<E> {
  readonly length: number;
  readonly chunks: Stream.Stream<Uint8Array, E>;
}

/** One request to a platform. */
export interface PlatformRequest<E = never> {
  readonly url: URL;
  readonly method: Method;
  readonly headers: Readonly<Record<string, string>>;
  /** The body in one piece (JSON, an image, one chunk of a chunked upload); null with none, or with `stream`. */
  readonly body: Uint8Array | null;
  /** A large body streamed in place of `body`: never a whole video in memory. */
  readonly stream?: Upload<E>;
  /** The most of the answer read; a megabyte unless said. */
  readonly maxBytes?: number;
  /** For the whole exchange; 20 seconds unless said, longer for an upload. */
  readonly timeout?: Duration.Input;
}

/** What the platform answered: its status, headers (lower-case names) and body. */
export interface PlatformAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

/**
 * Why no answer came back. `unsent`: the request never left (the address
 * was refused before any connection: not HTTPS, not public, a host that
 * does not resolve), so nothing can have changed there. `lost`: it may
 * have reached the platform (the connection broke, the time ran out), so a
 * call that changes something must be counted as maybe done.
 */
export interface NoAnswer {
  readonly _tag: "NoAnswer";
  readonly sent: "unsent" | "lost";
  /** For `unsent`, why: the guard's reason, never the address. */
  readonly reason: "notHttps" | "notPublic" | "ownServer" | "unknownHost" | "lookupFailed" | null;
}

/**
 * How the adapters reach the platforms, and the servers members name (a
 * Mastodon instance, a Bluesky PDS): every address checked before it is
 * called, no redirect followed, no trace context sent, answers cut at a
 * limit, no span (an address may hold a secret). Never logs a request, a
 * header or an answer.
 */
export class PlatformHttp extends Context.Service<
  PlatformHttp,
  {
    readonly send: <E = never>(
      request: PlatformRequest<E>,
    ) => Effect.Effect<PlatformAnswer, NoAnswer | E>;
  }
>()("Peal/Platforms/PlatformHttp") {}

const defaultTimeout = Duration.seconds(20);
const defaultMaxBytes = 1024 * 1024;

/**
 * Over the server's guarded client for addresses people chose
 * (`Outbound/PublicHttp.ts`), with every method a platform's API takes.
 */
export const PlatformHttpLive = Layer.effect(
  PlatformHttp,
  Effect.gen(function* () {
    const http = yield* PublicHttp;

    return PlatformHttp.of({
      send: <E>({ url, method, headers, body, stream, maxBytes, timeout }: PlatformRequest<E>) =>
        Effect.gen(function* () {
          const platform = yield* CurrentPlatform;
          const started = yield* Clock.currentTimeMillis;
          // The streamed body's own failure, kept apart from the transport's: the request was cut before its end.
          let cut: { readonly error: E } | undefined;
          const streamed =
            stream === undefined
              ? {}
              : {
                  stream: {
                    length: stream.length,
                    chunks: stream.chunks.pipe(
                      Stream.mapError((error) => {
                        cut = { error };
                        return new TransportFailed();
                      }),
                    ),
                  },
                };
          return yield* http
            .send({
              url,
              method,
              headers,
              body,
              ...streamed,
              maxBytes: maxBytes ?? defaultMaxBytes,
              timeout: timeout ?? defaultTimeout,
            })
            .pipe(
              Effect.tap(({ status }) =>
                Effect.flatMap(Clock.currentTimeMillis, (ended) => {
                  const { statusClass, outcome } = classifyPlatformStatus(status);
                  return recordPlatformHttp({
                    platform,
                    statusClass,
                    outcome,
                    durationMs: Math.max(0, ended - started),
                  });
                }),
              ),
              Effect.tapError((failure) =>
                Effect.flatMap(Clock.currentTimeMillis, (ended) =>
                  recordPlatformHttp({
                    platform,
                    statusClass: failure._tag === "OutboundRefused" ? "unsent" : "lost",
                    outcome: "error",
                    durationMs: Math.max(0, ended - started),
                  }),
                ),
              ),
              Effect.mapBoth({
                onFailure: (failure): NoAnswer | E => {
                  if (cut !== undefined) return cut.error;
                  return failure._tag === "OutboundRefused"
                    ? { _tag: "NoAnswer", sent: "unsent", reason: failure.reason }
                    : { _tag: "NoAnswer", sent: "lost", reason: null };
                },
                onSuccess: ({ status, headers: answered, body: bytes }) => ({
                  status,
                  headers: answered,
                  body: bytes,
                }),
              }),
            );
        }),
    });
  }),
);
