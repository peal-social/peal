import { Option, Schema } from "effect";
import type { Effect } from "effect";

import { staffGet } from "#api/staff.ts";
import type { serverStaff } from "#api/staff.ts";

// The accounts as staff read them, through the server's own staff routes
// (accounts are sign-in's, no model's): `GET /staff/users` and
// `GET /staff/users/<id>`. Reads only: no action on an account.

type Target = Effect.Success<ReturnType<typeof serverStaff>>;

const instant = Schema.NullOr(Schema.String);

/** An account as the search lists it. */
export const UserSummarySchema = Schema.Struct({
  banned: Schema.Boolean,
  createdAt: instant,
  email: Schema.NullOr(Schema.String),
  emailVerified: Schema.Boolean,
  name: Schema.NullOr(Schema.String),
  role: Schema.NullOr(Schema.String),
  userId: Schema.String,
});

export type UserSummary = typeof UserSummarySchema.Type;

const UsersPage = Schema.Struct({
  items: Schema.Array(UserSummarySchema),
  nextOffset: Schema.NullOr(Schema.Number),
});

/** One account: how they sign in, two-step, a ban, sessions open, their workspaces. */
export const UserDetailSchema = Schema.Struct({
  ...UserSummarySchema.fields,
  banExpiresAt: instant,
  banReason: Schema.NullOr(Schema.String),
  openSessions: Schema.Number,
  signInMethods: Schema.Array(Schema.String),
  twoStepEnabled: Schema.Boolean,
  workspaces: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      role: Schema.String,
      slug: Schema.String,
      workspaceId: Schema.String,
    })
  ),
});

export type UserDetail = typeof UserDetailSchema.Type;

/** Accounts whose address or name holds `query`, newest first, from `offset`. */
export const searchUsers = (
  target: Target,
  query: string | undefined,
  offset: number
) => {
  const params = new URLSearchParams();

  if (query !== undefined) {
    params.set("query", query);
  }

  if (offset > 0) {
    params.set("offset", String(offset));
  }

  const search = params.toString();

  return staffGet(target, {
    path: search === "" ? "users" : `users?${search}`,
    success: UsersPage,
  });
};

/** One account, by its id. */
export const userOf = (target: Target, userId: string) =>
  staffGet(target, {
    path: `users/${encodeURIComponent(userId)}`,
    success: UserDetailSchema,
  });

const decodeOffset = Schema.decodeUnknownOption(
  Schema.NumberFromString.check(
    Schema.isInt(),
    Schema.isBetween({ maximum: 999_999, minimum: 0 })
  )
);

/** Where a page of the search starts, from its `offset` parameter. */
export const offsetOf = (
  value: string | readonly string[] | undefined
): number => decodeOffset(value).pipe(Option.getOrElse(() => 0));
