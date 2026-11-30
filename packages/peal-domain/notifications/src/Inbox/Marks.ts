import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { NoticeId } from "../Notice/Notice.id.ts";

/**
 * What a person read: every notice issued up to `readUpTo`, and each one
 * after it they opened one by one. Opening all moves `readUpTo` and empties
 * the list, so it stays short however many notices come.
 */
export const Marks = Schema.Struct({
  readUpTo: Schema.NullOr(Schema.DateTimeUtc),
  read: Schema.Array(Schema.Struct({ noticeId: NoticeId, issuedAt: Schema.DateTimeUtc })),
});
export type Marks = typeof Marks.Type;

/** Whether the person read the notice issued at `issuedAt`. */
export const hasRead = (marks: Marks, noticeId: string, issuedAt: DateTime.Utc): boolean =>
  (marks.readUpTo !== null && DateTime.isLessThanOrEqualTo(issuedAt, marks.readUpTo)) ||
  marks.read.some((mark) => mark.noticeId === noticeId);
