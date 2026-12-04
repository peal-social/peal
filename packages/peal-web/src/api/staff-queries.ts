import { Effect, Layer, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpServerRequest } from "effect/http";
import { Query } from "effect/ui";
import { serverUrl } from "#api/server-url.ts";

export const StaffHttpErrorSchema = Schema.TaggedStruct("StaffHttpError", {
  message: Schema.String,
});

export const StaffHealthSchema = Schema.Struct({
  checkedAt: Schema.String,
  crons: Schema.Array(Schema.Struct({ cron: Schema.String, name: Schema.String })),
  ready: Schema.Boolean,
  reconnecting: Schema.Struct({
    accounts: Schema.Array(
      Schema.Struct({
        platform: Schema.optionalKey(Schema.String),
        socialAccountId: Schema.String,
        workspaceId: Schema.optionalKey(Schema.String),
      }),
    ),
    total: Schema.Int,
  }),
  release: Schema.NullOr(Schema.String),
});

export const StaffUserSummarySchema = Schema.Struct({
  banned: Schema.Boolean,
  createdAt: Schema.NullOr(Schema.String),
  email: Schema.NullOr(Schema.String),
  emailVerified: Schema.Boolean,
  name: Schema.NullOr(Schema.String),
  role: Schema.NullOr(Schema.String),
  userId: Schema.String,
});

export const StaffUsersPageSchema = Schema.Struct({
  items: Schema.Array(StaffUserSummarySchema),
  nextOffset: Schema.NullOr(Schema.Int),
});

export const StaffRateLimitsSchema = Schema.Struct({
  callers: Schema.Array(
    Schema.Struct({
      clientId: Schema.NullOr(Schema.String),
      count: Schema.Int,
      keyId: Schema.NullOr(Schema.String),
      kind: Schema.String,
      minute: Schema.String,
      overLimit: Schema.Boolean,
    }),
  ),
  perMinute: Schema.Int,
  withoutPaymentMethod: Schema.Int,
  workspaces: Schema.Array(
    Schema.Struct({
      perMinute: Schema.NullOr(Schema.Int),
      reason: Schema.String,
      setAt: Schema.String,
      setBy: Schema.String,
      workspaceId: Schema.String,
    }),
  ),
});

const fetchStaffJson = <A>(
  path: string,
  schema: Schema.Decoder<A>,
  fallbackMessage: string,
): Effect.Effect<A, typeof StaffHttpErrorSchema.Type> =>
  Effect.gen(function* readStaffEndpoint() {
    const request = yield* Effect.serviceOption(HttpServerRequest.HttpServerRequest);
    const client = yield* HttpClient.HttpClient;
    const isServer = Option.isSome(request);
    const base = isServer
      ? (yield* serverUrl.pipe(Effect.orDie)).replace(/\/+$/u, "")
      : globalThis.location === undefined
        ? ""
        : globalThis.location.origin;
    const url = isServer ? `${base}/staff/${path}` : `${base}/api/staff/${path}`;
    const cookie = Option.match(request, {
      onNone: () => undefined,
      onSome: (req) => req.headers["cookie"],
    });
    const req =
      cookie === undefined
        ? HttpClientRequest.get(url)
        : HttpClientRequest.get(url).pipe(HttpClientRequest.setHeader("cookie", cookie));
    const res = yield* client.execute(req);

    if (res.status < 200 || res.status >= 300) {
      return yield* Effect.fail({
        _tag: "StaffHttpError" as const,
        message: `${fallbackMessage} (${String(res.status)})`,
      });
    }

    const raw = yield* res.json;

    return yield* Schema.decodeEffect(schema)(raw);
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError((cause) => ({
      _tag: "StaffHttpError" as const,
      message:
        typeof cause === "object" && cause !== null && "message" in cause
          ? String(cause.message)
          : fallbackMessage,
    })),
  );

export class StaffHealthQuery extends Query.Service<StaffHealthQuery>()("peal/StaffHealth", {
  args: Schema.Struct({}),
  error: StaffHttpErrorSchema,
  staleTime: "10 seconds",
  success: StaffHealthSchema,
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(() =>
      fetchStaffJson("health", StaffHealthSchema, "Could not load server health."),
    ),
  );
}

export class StaffUsersQuery extends Query.Service<StaffUsersQuery>()("peal/StaffUsers", {
  args: Schema.Struct({ query: Schema.String }),
  error: StaffHttpErrorSchema,
  staleTime: "10 seconds",
  success: StaffUsersPageSchema,
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ query }) => {
      const qs = query.trim() === "" ? "" : `?query=${encodeURIComponent(query.trim())}`;

      return fetchStaffJson(`users${qs}`, StaffUsersPageSchema, "Could not load accounts.");
    }),
  );
}

export class StaffRateLimitsQuery extends Query.Service<StaffRateLimitsQuery>()(
  "peal/StaffRateLimits",
  {
    args: Schema.Struct({}),
    error: StaffHttpErrorSchema,
    staleTime: "10 seconds",
    success: StaffRateLimitsSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.succeed(() =>
      fetchStaffJson("rate-limits", StaffRateLimitsSchema, "Could not load rate limits."),
    ),
  );
}

export const StaffHttpQueriesLayer = Layer.mergeAll(
  StaffHealthQuery.layer,
  StaffUsersQuery.layer,
  StaffRateLimitsQuery.layer,
);
