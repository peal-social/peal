import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { type Presented, Authenticator, presentedBy } from "../Auth/Authenticator.ts";
import { isMcpPath } from "../Auth/OAuth.ts";
import { RateCounter, RateCounterLive, type Standing, standingHeaders } from "./RateLimit.ts";

const isRpc = (path: string) => path.startsWith("/rpc/") || path.startsWith("/api/rpc/");

type MessageHeaders = ReadonlyArray<readonly [string, string]>;

/**
 * The headers one Domain-protocol request is judged with, as the RPC
 * server builds them: the HTTP request's, then the message's own after
 * them, a header given twice joined ("a, b"), and the `rpc` surface the
 * route sets.
 */
const merged = (http: Headers.Headers, own: MessageHeaders): Headers.Headers => {
  const record: Record<string, string> = {};
  Object.assign(record, http);
  for (const [name, value] of own) {
    const key = name.toLowerCase();
    const before = record[key];
    record[key] = before === undefined ? value : `${before}, ${value}`;
  }
  record[surfaceHeader] = "rpc";
  return Headers.fromInput(record);
};

/** Each request message's own headers, in an NDJSON body; other messages and lines are left out. */
const requestsIn = (body: string): ReadonlyArray<MessageHeaders> =>
  body.split("\n").flatMap((line) => {
    if (line.trim() === "") return [];
    try {
      const message = JSON.parse(line) as { _tag?: unknown; headers?: unknown };
      return message._tag === "Request" && Array.isArray(message.headers)
        ? [message.headers as MessageHeaders]
        : [];
    } catch {
      return [];
    }
  });

const counts = (presented: Presented) => presented._tag === "Bearer";

/**
 * The rate limit of the public API, on the Domain protocol (`/rpc/*`,
 * `/api/rpc/*`) and MCP (`/mcp`, `/api/mcp`) too: a key, a partner key or an
 * application counts one request per call over the protocol (each message
 * of a body, with the credential the session will read, its own headers
 * included) and one per MCP request, on the same windows as `/api/v1`. A
 * browser's session (a cookie) counts nothing, nor a live read over a
 * WebSocket. Past the limit, 429 with `Retry-After`, and nothing of the
 * body is run; within it, an MCP answer says where the caller stands.
 */
export const ProtocolRateLimit = HttpRouter.middleware(
  Effect.gen(function* () {
    const authenticator = yield* Authenticator;
    const counter = yield* RateCounter;

    /** Counts one call judged with `headers`: where its caller stands, or none when it counts nothing. */
    const counted = (headers: Headers.Headers) =>
      counts(presentedBy(headers))
        ? authenticator.authenticate(headers, { write: false }).pipe(
            Effect.option,
            Effect.flatMap((actor) =>
              Option.isNone(actor)
                ? Effect.succeed(Option.none<Standing>())
                : counter.count(actor.value),
            ),
          )
        : Effect.succeed(Option.none<Standing>());

    const past = (standing: Option.Option<Standing>) =>
      Option.isSome(standing) && standing.value.count > standing.value.limit;

    return (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const path = request.url.split("?")[0] ?? "";
        if (isMcpPath(path)) {
          const standing = yield* counted(Headers.set(request.headers, surfaceHeader, "mcp"));
          if (Option.isSome(standing) && past(standing)) {
            return HttpServerResponse.jsonUnsafe(
              {
                jsonrpc: "2.0",
                id: null,
                error: { code: -32000, message: "Rate limited: wait before sending again." },
              },
              {
                status: 429,
                headers: {
                  "retry-after": String(standing.value.reset),
                  ...standingHeaders(standing.value),
                },
              },
            );
          }
          const response = yield* httpEffect;
          return Option.isSome(standing)
            ? HttpServerResponse.setHeaders(response, standingHeaders(standing.value))
            : response;
        }
        if (!isRpc(path) || request.headers["upgrade"]?.toLowerCase() === "websocket")
          return yield* httpEffect;
        const body = yield* Effect.orDie(request.text);
        const each = yield* Effect.forEach(
          requestsIn(body),
          (own) => counted(merged(request.headers, own)),
          { concurrency: 1 },
        );
        const over = each.find(past);
        if (over !== undefined && Option.isSome(over)) {
          const { limit, reset } = over.value;
          return HttpServerResponse.jsonUnsafe(
            { _tag: "RateLimited", limit, retryAfterSeconds: reset },
            {
              status: 429,
              headers: { "retry-after": String(reset), ...standingHeaders(over.value) },
            },
          );
        }
        // The body is read once: the route reads it again from here.
        const read = Object.create(request, {
          text: { value: Effect.succeed(body) },
        }) as typeof request;
        return yield* httpEffect.pipe(Effect.provideService(HttpServerRequest, read));
      });
  }),
  { global: true },
).pipe(Layer.provide(RateCounterLive));
