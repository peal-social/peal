import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PublicHttp } from "../Outbound/PublicHttp.ts";
import type { Method } from "../Outbound/Transport.ts";

/** One request to a platform. */
export interface PlatformRequest {
  readonly url: URL;
  readonly method: Method;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array | null;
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
  { readonly send: (request: PlatformRequest) => Effect.Effect<PlatformAnswer, NoAnswer> }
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
      send: ({ url, method, headers, body, maxBytes, timeout }) =>
        http
          .send({
            url,
            method,
            headers,
            body,
            maxBytes: maxBytes ?? defaultMaxBytes,
            timeout: timeout ?? defaultTimeout,
          })
          .pipe(
            Effect.map(({ status, headers: answered, body: bytes }) => ({ status, headers: answered, body: bytes })),
            Effect.mapError(
              (failure): NoAnswer =>
                failure._tag === "OutboundRefused"
                  ? { _tag: "NoAnswer", sent: "unsent", reason: failure.reason }
                  : { _tag: "NoAnswer", sent: "lost", reason: null },
            ),
          ),
    });
  }),
);
