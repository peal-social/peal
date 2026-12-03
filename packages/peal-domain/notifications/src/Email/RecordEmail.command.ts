import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { NoticeId } from "../Notice/Notice.id.ts";
import { EmailId } from "./Email.id.ts";

const NoticeIds = Schema.Array(NoticeId);

/**
 * How an email's run ended:
 *
 * - `Sent`: the transport took it with the notices still wanted; the others
 *   were skipped (resolved, turned off, or their reader may no longer read
 *   them).
 * - `Skipped`: nothing went, as nothing was still wanted, or the person is
 *   gone.
 * - `Failed`: the transport refused it for good, or for now until the last
 *   try.
 */
export const EmailOutcome = Schema.Union([
  Schema.TaggedStruct("Sent", { sent: NoticeIds, skipped: NoticeIds }),
  Schema.TaggedStruct("Skipped", {
    reason: Schema.Literals(["nothingWanted", "readerGone"]),
    skipped: NoticeIds,
  }),
  Schema.TaggedStruct("Failed", {
    reason: Schema.Literals(["refused", "gaveUp"]),
    noticeIds: NoticeIds,
  }),
]);
export type EmailOutcome = typeof EmailOutcome.Type;

/** The transport took the email, telling `sent`; `skipped` were no longer wanted. */
export class EmailSent extends Domain.Event("EmailSent", {
  emailId: EmailId,
  sent: NoticeIds,
  skipped: NoticeIds,
}) {}

/** The email did not go, and why. */
export class EmailSkipped extends Domain.Event("EmailSkipped", {
  emailId: EmailId,
  reason: Schema.Literals(["nothingWanted", "readerGone"]),
  skipped: NoticeIds,
}) {}

/** The email could not be sent; its notices stay in the app. */
export class EmailFailed extends Domain.Event("EmailFailed", {
  emailId: EmailId,
  reason: Schema.Literals(["refused", "gaveUp"]),
  noticeIds: NoticeIds,
}) {}

/** Report how an email's run ended. Sent by `SendEmail`; never refused, recorded once per email. */
export class RecordEmail extends Domain.Command(
  "RecordEmail",
  {
    input: { userId: UserId, emailId: EmailId, outcome: EmailOutcome },
    events: [EmailSent, EmailSkipped, EmailFailed],
  },
  { description: "Records how a person's email of notices ended." },
) {}
