import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { NoticeId } from "../Notice/Notice.id.ts";
import { EmailId } from "./Email.id.ts";

/** The email's window closed: it goes with these notices. */
export class EmailClosed extends Domain.Event("EmailClosed", {
  emailId: EmailId,
  noticeIds: Schema.Array(NoticeId),
}) {}

/**
 * The window of the person's email closed. Scheduled by `Window` when the
 * email opens; never refused, and records nothing for an email no longer
 * open.
 */
export class CloseEmail extends Domain.Command(
  "CloseEmail",
  { input: { userId: UserId, emailId: EmailId }, events: [EmailClosed] },
  { description: "Closes the window of a person's email, which then goes." },
) {}
