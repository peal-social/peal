import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { NoticeId } from "../Notice/Notice.id.ts";
import { NotYours } from "../NotYours.rejection.ts";
import { Marks } from "./Marks.ts";
import { NoticeNotFound } from "./NoticeNotFound.rejection.ts";

/** The person read one notice. */
export class NoticeRead extends Domain.Event("NoticeRead", {
  noticeId: NoticeId,
  issuedAt: Schema.DateTimeUtc,
}) {}

/**
 * Mark one of one's own notices read. A notice read already records
 * nothing. The person themself only: not an API key, nor staff acting as
 * them.
 */
export class MarkRead extends Domain.Command(
  "MarkRead",
  {
    middleware: [Session, Audited],
    input: { userId: UserId, noticeId: NoticeId },
    events: [NoticeRead],
    rejects: [NotSignedIn, PersonRequired, NotYours, NoticeNotFound],
    reply: Marks.fields,
  },
  { description: "Marks one of your notices read. Replies what you have read." },
) {}
