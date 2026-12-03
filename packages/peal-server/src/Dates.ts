import * as DateTime from "effect/DateTime";

/**
 * The JavaScript `Date` at an instant, for what takes one (Drizzle's
 * columns, Better Auth, the stores' ports): Effect's `DateTime` is the
 * instant, and this its `Date`.
 */
export const dateAt = (instant: DateTime.DateTime | Date | number | string): Date =>
  DateTime.toDateUtc(DateTime.makeUnsafe(instant));
