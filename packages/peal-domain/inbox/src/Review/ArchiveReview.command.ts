import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ReviewId } from "./Review.id.ts";
import { ReviewNotFound } from "./ReplyToReview.command.ts";
import { ReviewLookup } from "./ReviewLookup.middleware.ts";

/**
 * A member set a review aside: it needs no answer, or was answered
 * elsewhere. It carries where the review lives, as a review's first event
 * may be this one.
 */
export class ReviewArchived extends Domain.Event("ReviewArchived", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
}) {}

/** Set a review aside. Archiving one already archived records nothing. */
export class ArchiveReview extends Domain.Command(
  "ArchiveReview",
  {
    middleware: [Session, Audited, ReviewLookup],
    input: { reviewId: ReviewId },
    events: [ReviewArchived],
    rejects: [MissingPermission, ReviewNotFound],
  },
  { description: "Sets a review aside: it needs no answer. Needs inbox:reply." },
) {}
