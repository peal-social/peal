import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { dayOfBook, type StaffBook } from "./StaffBook.id.ts";

/**
 * Where a ban until lifted sits in its `StaffDay` book: its commit time and
 * sequence number within that book. Optional so state and events recorded
 * before ordering was tracked keep decoding.
 */
export const BanMark = Schema.Struct({
  at: Schema.optionalKey(Schema.DateTimeUtc),
  seq: Schema.optionalKey(Schema.Int),
});
export type BanMark = typeof BanMark.Type;

/**
 * Where a lifting sits in the staff's audit log: its UTC day, plus its commit
 * time and sequence number within that day's `bans` book.
 */
export const LiftMark = Schema.Struct({
  liftedOn: CalendarDay,
  at: Schema.optionalKey(Schema.DateTimeUtc),
  seq: Schema.optionalKey(Schema.Int),
});
export type LiftMark = typeof LiftMark.Type;

/**
 * Whether a ban until lifted in `book` at `ban` happened before `lift`, so
 * `lift` releases it.
 *
 * Within one `StaffDay` book, stream `seq` is a strict total order even when a
 * ban, lifting and re-ban commit within the same millisecond. Across days, the
 * commit timestamp orders them, breaking ties by UTC calendar day. Legacy
 * records without `seq` or `at` fall back to day order (releasing same-day
 * holds as before).
 */
export const isCoveredByLift = (
  book: StaffBook,
  ban: BanMark | undefined,
  lift: LiftMark,
): boolean => {
  const banDay = dayOfBook(book);
  if (banDay === lift.liftedOn) {
    if (ban?.seq !== undefined && lift.seq !== undefined) {
      return ban.seq < lift.seq;
    }
    if (ban?.at !== undefined && lift.at !== undefined) {
      return DateTime.toEpochMillis(ban.at) <= DateTime.toEpochMillis(lift.at);
    }
    return true;
  }
  if (ban?.at !== undefined && lift.at !== undefined) {
    const diff = DateTime.toEpochMillis(ban.at) - DateTime.toEpochMillis(lift.at);
    if (diff !== 0) return diff < 0;
  }
  return banDay < lift.liftedOn;
};

/** Whether lifting `candidate` is strictly newer than `current`. */
export const isLaterLift = (candidate: LiftMark, current: LiftMark): boolean => {
  if (candidate.liftedOn === current.liftedOn) {
    if (candidate.seq !== undefined && current.seq !== undefined) {
      return candidate.seq > current.seq;
    }
    if (candidate.at !== undefined && current.at !== undefined) {
      return DateTime.toEpochMillis(candidate.at) > DateTime.toEpochMillis(current.at);
    }
    return false;
  }
  if (candidate.at !== undefined && current.at !== undefined) {
    const diff = DateTime.toEpochMillis(candidate.at) - DateTime.toEpochMillis(current.at);
    if (diff !== 0) return diff > 0;
  }
  return candidate.liftedOn > current.liftedOn;
};

/** Whether ban `candidate` on the same book is strictly newer than `current`. */
export const isLaterBan = (candidate: BanMark, current: BanMark): boolean => {
  if (candidate.seq !== undefined && current.seq !== undefined) {
    return candidate.seq > current.seq;
  }
  if (candidate.at !== undefined && current.at !== undefined) {
    return DateTime.toEpochMillis(candidate.at) > DateTime.toEpochMillis(current.at);
  }
  return false;
};
