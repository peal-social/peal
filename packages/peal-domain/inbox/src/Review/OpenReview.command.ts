import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ReviewId } from "./Review.id.ts";
import { ReviewNotFound } from "./ReplyToReview.command.ts";
import { ReviewLookup } from "./ReviewLookup.middleware.ts";

/** A member brought an archived review back among those that wait. */
export class ReviewOpened extends Domain.Event("ReviewOpened", {}) {}

/** Bring an archived review back. A review never archived records nothing. */
export class OpenReview extends Domain.Command(
  "OpenReview",
  {
    middleware: [Session, Audited, ReviewLookup],
    input: { reviewId: ReviewId },
    events: [ReviewOpened],
    rejects: [MissingPermission, ReviewNotFound],
  },
  { description: "Brings an archived review back among those that wait. Needs inbox:reply." },
) {}
