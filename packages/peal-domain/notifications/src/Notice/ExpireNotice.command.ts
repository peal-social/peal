import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { NoticeId } from "./Notice.id.ts";

/**
 * How long a notice is kept once it was asked for: its readers' lists show
 * it that long, then only its id is kept, so it is still told once.
 */
export const keep = Duration.days(180);

/** The notice's time is up: what it told and to whom is gone; its id stays, so it is never told again. */
export class NoticeExpired extends Domain.Event("NoticeExpired", {
  expiredAt: Schema.DateTimeUtc,
}) {}

/**
 * The notice was kept `keep`: forget what it told and to whom, and keep
 * only that it was told. Scheduled by `Retention` when the notice is asked
 * for; never refused, and records nothing for a notice that is not told.
 */
export class ExpireNotice extends Domain.Command(
  "ExpireNotice",
  { input: { noticeId: NoticeId }, events: [NoticeExpired] },
  {
    description:
      "Ends a notice's retention: it leaves every list, and only its id is kept, so it is told once.",
  },
) {}
