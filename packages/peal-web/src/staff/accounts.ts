import { DateTime, Effect, Schema } from "effect";
import type { Exit } from "effect";

import { browserStaff, staffPost } from "#api/staff.ts";
import type { StaffFailure } from "#api/staff.ts";

// What staff do to an account from the console, through the server's own
// staff routes (accounts are sign-in's, no model's): ban it and lift the
// ban, act as it for an hour, and stop. Each takes a reason, but the stop,
// and each is kept in the staff's audit log. Sent from the browser with
// its session cookie, from the app's origin, which the server checks.

/** How long a ban lasts, from now; `forever` lasts until staff lift it. */
export const BanDurationSchema = Schema.Literals([
  "forever",
  "day",
  "week",
  "month",
]);

export type BanDuration = typeof BanDurationSchema.Type;

const days: Readonly<Record<Exclude<BanDuration, "forever">, number>> = {
  day: 1,
  month: 30,
  week: 7,
};

/** When a ban of `duration` started at `now` ends; null for one until lifted. */
export const banEndOf = (
  duration: BanDuration,
  now: DateTime.Utc
): string | null =>
  duration === "forever"
    ? null
    : DateTime.formatIso(DateTime.add(now, { days: days[duration] }));

const run = async <A>(
  effect: Effect.Effect<A, StaffFailure>
): Promise<Exit.Exit<A, StaffFailure>> => await Effect.runPromiseExit(effect);

const path = (userId: string, action: string) =>
  `users/${encodeURIComponent(userId)}/${action}`;

const Banned = Schema.Struct({
  banned: Schema.Literal(true),
  expiresAt: Schema.NullOr(Schema.String),
});

/** Bans the account for `duration`, for `reason`: it is signed out everywhere. */
export const banAccount = async (
  userId: string,
  reason: string,
  duration: BanDuration
) =>
  await run(
    staffPost(browserStaff(), {
      body: { expiresAt: banEndOf(duration, DateTime.nowUnsafe()), reason },
      path: path(userId, "ban"),
      success: Banned,
    })
  );

/** Lifts the ban that holds the account, for `reason`. */
export const unbanAccount = async (userId: string, reason: string) =>
  await run(
    staffPost(browserStaff(), {
      body: { reason },
      path: path(userId, "unban"),
      success: Schema.Struct({ banned: Schema.Literal(false) }),
    })
  );

/**
 * Signs this browser in as the account for an hour, for `reason`: the
 * server sets the session's cookies, keeping the staff member's own aside.
 */
export const actAsAccount = async (userId: string, reason: string) =>
  await run(
    staffPost(browserStaff(), {
      body: { reason },
      path: path(userId, "impersonate"),
      success: Schema.Struct({ impersonating: Schema.String }),
    })
  );

/** Stops acting as the account: the staff member's own session comes back. */
export const stopActing = async () =>
  await run(
    staffPost(browserStaff(), {
      body: {},
      path: "impersonation/stop",
      success: Schema.Struct({ staffId: Schema.String }),
    })
  );
