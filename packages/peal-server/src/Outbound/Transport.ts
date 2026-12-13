import * as http from "node:http";
import * as https from "node:https";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Destination } from "./OutboundGuard.ts";

/** The methods sent to the hosts people chose and to the platforms. */
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * A body sent as it is read, never held whole: `length` bytes (its
 * `content-length`), each chunk written once the one before it left. A
 * chunk that fails ends the request before its body is whole, so nothing
 * the host could act on was sent.
 */
export interface StreamedBody {
  readonly length: number;
  readonly chunks: Stream.Stream<Uint8Array, TransportFailed>;
}

/** One request to a checked destination. */
export interface Exchange {
  readonly destination: Destination;
  readonly method: Method;
  readonly headers: Readonly<globalThis.Record<string, string>>;
  /** The body in one piece; null with none, or with `stream`. */
  readonly body: Uint8Array | null;
  /** A large body streamed in place of `body` (an upload of a video). */
  readonly stream?: StreamedBody;
  /** The most of the answer's body read: past it, reading stops and `overflowed` says so. */
  readonly maxBytes: number;
}

/** What the host answered: its status, its headers (names in lower case) and its body, up to the limit. */
export interface Answer {
  readonly status: number;
  readonly headers: Readonly<globalThis.Record<string, string>>;
  readonly body: Uint8Array;
  /** The host sent more than `maxBytes`: the body holds its first `maxBytes` only. */
  readonly overflowed: boolean;
}

/** The connection could not be made, or broke before the answer was read. Never says more: the error may name the address. */
export class TransportFailed extends Schema.TaggedError<
  TransportFailed,
  { readonly brand: unique symbol }
>()("TransportFailed", {}) {}

/**
 * Sends one request to the address the guard checked, never another: it
 * connects to `destination.address`, and gives the URL's host name as the
 * `Host` header and the TLS server name, so the certificate is checked
 * against the name. It follows no redirect (a 3xx is an answer), sends no
 * header it was not given (no trace context), reads at most `maxBytes` of
 * the answer, and drops the connection when interrupted.
 */
export class Transport extends Context.Service<
  Transport,
  { readonly exchange: (exchange: Exchange) => Effect.Effect<Answer, TransportFailed> }
>()("Peal/Outbound/Transport") {}

/** How the node transport connects: HTTPS on 443 in the server; plain HTTP on a local port only in tests. */
export interface TransportOptions {
  readonly secure: boolean;
  readonly port?: number;
  /** Certificates trusted besides the system's, for a test server. */
  readonly ca?: string;
}

const headersOf = (incoming: http.IncomingHttpHeaders): globalThis.Record<string, string> =>
  Record.mapEntries(Record.filter(incoming, Predicate.isNotUndefined), (value, name) => [
    name.toLowerCase(),
    Array.isArray(value) ? value.join(", ") : value,
  ]);

/** The transport over `node:https` (or `node:http` in tests), which Bun implements too. */
export const nodeTransport = (options: TransportOptions) =>
  Layer.succeed(
    Transport,
    Transport.of({
      exchange: ({ destination, method, headers, body, stream, maxBytes }) =>
        Effect.suspend(() => {
          const { url } = destination;
          const hostname = url.hostname.replace(/^\[|\]$/gu, "");
          const length =
            stream === undefined ? (body === null ? null : body.byteLength) : stream.length;
          const answered = Deferred.makeUnsafe<Answer, TransportFailed>();
          const open = () =>
            (options.secure ? https.request : http.request)({
              host: destination.address,
              family: destination.family,
              port: options.port ?? (options.secure ? 443 : 80),
              method,
              path: `${url.pathname}${url.search}`,
              headers: {
                ...headers,
                host: url.host,
                ...(length === null ? {} : { "content-length": String(length) }),
              },
              ...(options.secure
                ? {
                    minVersion: "TLSv1.3",
                    servername: hostname,
                    ...(options.ca === undefined ? {} : { ca: options.ca }),
                  }
                : {}),
              agent: false,
            });
          // Node refuses a header it cannot send (a line break in a value) by throwing, before anything leaves.
          let request: http.ClientRequest;
          try {
            request = open();
          } catch {
            return Effect.fail(new TransportFailed());
          }
          let settled = false;
          const fail = () => {
            if (settled) return;
            settled = true;
            request.destroy();
            Deferred.doneUnsafe(answered, Effect.fail(new TransportFailed()));
          };
          request.on("error", fail);
          request.on("response", (response) => {
            const chunks: Array<Uint8Array> = [];
            let received = 0;
            const finish = (overflowed: boolean) => {
              if (settled) return;
              settled = true;
              const bytes = Buffer.concat(chunks);
              Deferred.doneUnsafe(
                answered,
                Effect.succeed({
                  status: response.statusCode ?? 0,
                  headers: headersOf(response.headers),
                  body: new Uint8Array(bytes.subarray(0, maxBytes)),
                  overflowed,
                }),
              );
            };
            response.on("data", (chunk: Buffer) => {
              chunks.push(chunk);
              received += chunk.byteLength;
              if (received > maxBytes) {
                finish(true);
                request.destroy();
              }
            });
            response.on("end", () => finish(false));
            response.on("error", fail);
            response.on("aborted", fail);
          });
          // One chunk at a time: the next is read once this one left, so a slow host holds one chunk, not the file.
          const write = (chunk: Uint8Array) =>
            Effect.callback<void, TransportFailed>((resume) => {
              request.write(chunk, (error) =>
                resume(error ? Effect.fail(new TransportFailed()) : Effect.void),
              );
            });
          let written = 0;
          const sending =
            stream === undefined
              ? Effect.sync(() => request.end(body === null ? undefined : Buffer.from(body)))
              : stream.chunks.pipe(
                  Stream.runForEach((chunk) => {
                    written += chunk.byteLength;
                    return written > stream.length
                      ? Effect.fail(new TransportFailed())
                      : write(chunk);
                  }),
                  Effect.flatMap(() =>
                    written === stream.length
                      ? Effect.sync(() => request.end())
                      : Effect.fail(new TransportFailed()),
                  ),
                );
          // The answer may come before the body is whole (a host refusing it early): it wins, the rest is not sent.
          return Effect.raceFirst(
            Deferred.await(answered),
            Effect.andThen(sending, Effect.never),
          ).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                settled = true;
                request.destroy();
              }),
            ),
          );
        }),
    }),
  );

/** The transport the server runs: HTTPS on the default port. */
export const NodeTransport = nodeTransport({ secure: true });
