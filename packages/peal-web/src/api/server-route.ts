import { Effect, Predicate, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

// The server's plain routes the browser calls beside the models' Apis, on
// the app's own origin (src/proxy.ts forwards `/api/*`): those that talk to
// a platform or the payment provider, which the models leave to the
// server (the connect routes, checkout, the billing portal). The cookie is
// the session and the `peal-workspace` header names the workspace, as for
// the Apis. A refusal answers its kind (`{ "_tag": … }`) and, where it has
// one, its reason; never a platform's words.

/** A refusal the route answered, by its kind, or `Unavailable` when no answer came. */
export class RouteRefused extends Schema.TaggedError<
  RouteRefused,
  { readonly brand: unique symbol }
>()("RouteRefused", {
  kind: Schema.String,
  reason: Schema.optionalKey(Schema.String),
}) {}

const RefusalSchema = Schema.Struct({
  _tag: Schema.String,
  reason: Schema.optionalKey(Schema.String),
});

const decodeRefusal = Schema.decodeUnknownOption(RefusalSchema);

/** A JSON body: a key left undefined is not sent. */
export type RouteBody = Readonly<
  Record<string, string | number | boolean | null | readonly string[] | undefined>
>;

const unavailable = RouteRefused.make({ kind: "Unavailable" });

/**
 * Calls one of the server's routes: a GET without `body`, a POST with
 * one. Answers the body as `answer` decodes it, or fails with the route's
 * refusal; a route the server does not have (404 with no kind) is
 * `NotFound`.
 */
export const callRoute = <A>(
  request: {
    readonly path: string;
    readonly body?: RouteBody;
    readonly workspaceId?: string | null;
    /** Headers of the route's own (a connect link's token). */
    readonly headers?: Readonly<Record<string, string>>;
  },
  answer: Schema.Codec<A, unknown>,
): Effect.Effect<A, RouteRefused> =>
  Effect.gen(function* requested() {
    if (typeof globalThis.location === "undefined" || globalThis.location.origin === "") {
      return yield* unavailable;
    }

    const client = yield* HttpClient.HttpClient;
    const url = new URL(request.path, globalThis.location.origin);

    const headers =
      request.workspaceId === null || request.workspaceId === undefined
        ? { ...request.headers }
        : { ...request.headers, [workspaceHeader]: request.workspaceId };

    const sent =
      request.body === undefined
        ? HttpClientRequest.get(url, { headers })
        : HttpClientRequest.post(url, { headers }).pipe(
            HttpClientRequest.bodyJsonUnsafe(request.body),
          );

    const response = yield* client.execute(sent);
    // A route the server does not have may answer no JSON at all.
    const body = yield* response.json.pipe(Effect.orElseSucceed(() => null));

    if (response.status >= 400) {
      return yield* decodeRefusal(body).pipe(
        Effect.fromOption,
        Effect.map(({ _tag, reason }) =>
          RouteRefused.make(reason === undefined ? { kind: _tag } : { kind: _tag, reason }),
        ),
        Effect.orElseSucceed(() =>
          RouteRefused.make({
            kind: response.status === 404 ? "NotFound" : "Unavailable",
          }),
        ),
        Effect.flatMap(Effect.fail),
      );
    }

    return yield* Schema.decodeEffect(answer)(body);
  }).pipe(
    Effect.mapError((failure) =>
      Predicate.isTagged(failure, "RouteRefused") && Schema.is(RouteRefused)(failure)
        ? failure
        : unavailable,
    ),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, {
      credentials: "same-origin",
    }),
  );
