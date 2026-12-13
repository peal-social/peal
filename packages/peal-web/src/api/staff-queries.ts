import { Effect, Layer, Option, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { Query } from "effect/ui";
import { browserStaff, serverStaff, staffGet, StaffRefused } from "#api/staff.ts";
import { classifyStaffFailure, StaffErrorKeySchema } from "#staff/errors.ts";
import { queryOf } from "#staff/paging.ts";

export const StaffHttpErrorSchema = Schema.TaggedStruct("StaffHttpError", {
  errorKey: StaffErrorKeySchema,
  message: Schema.String,
  status: Schema.NullOr(Schema.Int),
  tag: Schema.NullOr(Schema.String),
});

export type StaffHttpError = typeof StaffHttpErrorSchema.Type;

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

export const StaffUserWorkspaceSchema = Schema.Struct({
  name: Schema.String,
  role: Schema.String,
  slug: Schema.String,
  workspaceId: Schema.String,
});

export const StaffUserDetailSchema = Schema.Struct({
  ...StaffUserSummarySchema.fields,
  banExpiresAt: Schema.NullOr(Schema.String),
  banReason: Schema.NullOr(Schema.String),
  openSessions: Schema.Int,
  signInMethods: Schema.Array(Schema.String),
  twoStepEnabled: Schema.Boolean,
  workspaces: Schema.Array(StaffUserWorkspaceSchema),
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
): Effect.Effect<A, StaffHttpError> =>
  Effect.gen(function* readStaffEndpoint() {
    const request = yield* Effect.serviceOption(HttpServerRequest.HttpServerRequest);
    const target = Option.isSome(request)
      ? yield* serverStaff(request.value.headers["cookie"] ?? "").pipe(Effect.orDie)
      : browserStaff();

    return yield* staffGet(target, { path, success: schema });
  }).pipe(
    Effect.mapError((failure): StaffHttpError => {
      const { key, tag } = classifyStaffFailure(failure);

      return Schema.is(StaffRefused)(failure)
        ? {
            _tag: "StaffHttpError",
            errorKey: key,
            message: `${fallbackMessage} (${String(failure.status)})`,
            status: failure.status,
            tag,
          }
        : {
            _tag: "StaffHttpError",
            errorKey: key,
            message: fallbackMessage,
            status: null,
            tag: null,
          };
    }),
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
  args: Schema.Struct({
    offset: Schema.optionalKey(Schema.Int),
    query: Schema.String,
  }),
  error: StaffHttpErrorSchema,
  staleTime: "10 seconds",
  success: StaffUsersPageSchema,
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ offset, query }) => {
      const params = new URLSearchParams();
      const cleaned = queryOf(query);

      if (cleaned !== undefined) {
        params.set("query", cleaned);
      }

      if (offset !== undefined && offset > 0) {
        params.set("offset", String(offset));
      }

      const qs = params.toString();

      return fetchStaffJson(
        qs === "" ? "users" : `users?${qs}`,
        StaffUsersPageSchema,
        "Could not load accounts.",
      );
    }),
  );
}

export class StaffUserDetailQuery extends Query.Service<StaffUserDetailQuery>()(
  "peal/StaffUserDetail",
  {
    args: Schema.Struct({ userId: Schema.String }),
    error: StaffHttpErrorSchema,
    staleTime: "10 seconds",
    success: StaffUserDetailSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ userId }) =>
      fetchStaffJson(
        `users/${encodeURIComponent(userId)}`,
        StaffUserDetailSchema,
        "Could not load account.",
      ),
    ),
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
  StaffUserDetailQuery.layer,
  StaffRateLimitsQuery.layer,
);
