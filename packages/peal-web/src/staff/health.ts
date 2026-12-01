import { Schema } from "effect";
import type { Effect } from "effect";
import { DueAnswer } from "peal-domain-publishing/Post/Due.query";

import { staffGet, staffQuery } from "#api/staff.ts";
import type { serverStaff } from "#api/staff.ts";

// The console's reads of the server itself: its health (`GET /staff/health`,
// with Effect Cluster's runners and waiting work, and the crons), the posts
// due across every workspace (publishing's staff `Due`), and the public
// API's rate limits (`GET /staff/rate-limits`). Ids, counts and times only.

type Target = Effect.Success<ReturnType<typeof serverStaff>>;

/** The work one entity type of the cluster has waiting. */
export const WaitingWorkSchema = Schema.Struct({
  entityType: Schema.String,
  late: Schema.Number,
  oldestDueAt: Schema.NullOr(Schema.String),
  waiting: Schema.Number,
});

/** What `GET /staff/health` answers. */
export const ServerHealthSchema = Schema.Struct({
  checkedAt: Schema.String,
  cluster: Schema.Struct({
    clustered: Schema.Boolean,
    runners: Schema.Struct({
      healthy: Schema.Number,
      registered: Schema.Number,
    }),
    work: Schema.Array(WaitingWorkSchema),
  }),
  crons: Schema.Array(
    Schema.Struct({ cron: Schema.String, name: Schema.String })
  ),
  ready: Schema.Boolean,
  release: Schema.NullOr(Schema.String),
});

export type ServerHealth = typeof ServerHealthSchema.Type;

export type PostsDue = typeof DueAnswer.Type;

/** The server's health. */
export const serverHealth = (target: Target) =>
  staffGet(target, { path: "health", success: ServerHealthSchema });

/** The posts due within the hour and those overdue, in every workspace. */
export const postsDue = (target: Target) =>
  staffQuery(target, {
    input: {},
    model: "publishing",
    name: "Due",
    success: DueAnswer,
  });

/** One caller's busiest minute, as the rate-limits page lists it. */
export const RateCallerSchema = Schema.Struct({
  clientId: Schema.NullOr(Schema.String),
  count: Schema.Number,
  keyId: Schema.NullOr(Schema.String),
  kind: Schema.Literals(["key", "application", "other"]),
  minute: Schema.String,
  overLimit: Schema.Boolean,
  userId: Schema.NullOr(Schema.String),
});

export type RateCaller = typeof RateCallerSchema.Type;

/** What `GET /staff/rate-limits` answers. */
export const RateLimitsSchema = Schema.Struct({
  callers: Schema.Array(RateCallerSchema),
  perMinute: Schema.Number,
  since: Schema.String,
  withoutPaymentMethod: Schema.Number,
});

export type RateLimits = typeof RateLimitsSchema.Type;

/** The API's limits and the busiest callers of the last minutes. */
export const rateLimits = (target: Target) =>
  staffGet(target, { path: "rate-limits", success: RateLimitsSchema });
