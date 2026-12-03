import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { NoticeId } from "../Notice/Notice.id.ts";
import { EmailId } from "./Email.id.ts";

/**
 * How long an email waits for more notices once its first is queued: what
 * a person is told within it goes in one email.
 */
export const window = Duration.minutes(5);

/**
 * The notice goes in the person's email `emailId`, which leaves at
 * `closesAt`; `opened` when the notice began it.
 */
export class NoticeQueued extends Domain.Event("NoticeQueued", {
  noticeId: NoticeId,
  emailId: EmailId,
  closesAt: Schema.DateTimeUtc,
  opened: Schema.Boolean,
}) {}

/**
 * Put a notice in the person's next email. The first opens an email that
 * waits `window` for others; those that come meanwhile join it. Sent by the
 * `Mailing` policy for each reader the notice is emailed to; never refused.
 */
export class QueueNotice extends Domain.Command(
  "QueueNotice",
  { input: { userId: UserId, noticeId: NoticeId }, events: [NoticeQueued] },
  {
    description:
      "Puts a notice in the person's next email, which gathers what comes within a few minutes.",
  },
) {}
