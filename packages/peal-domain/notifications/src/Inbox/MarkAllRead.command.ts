import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import * as Schema from "effect/Schema";
import { NotYours } from "../NotYours.rejection.ts";
import { Marks } from "./Marks.ts";

/** The person read every notice issued up to `upTo`. */
export class AllRead extends Domain.Event("AllRead", { upTo: Schema.DateTimeUtc }) {}

/** Mark every one of one's own notices read, up to now. The person themself only. */
export class MarkAllRead extends Domain.Command(
  "MarkAllRead",
  {
    middleware: [Session, Audited],
    input: { userId: UserId },
    events: [AllRead],
    rejects: [NotSignedIn, PersonRequired, NotYours],
    reply: Marks.fields,
  },
  { description: "Marks every one of your notices read, up to now. Replies what you have read." },
) {}
