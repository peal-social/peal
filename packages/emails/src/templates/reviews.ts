import { action, details, note, paragraph } from "../components.ts";
import { plainMailText } from "../escape.ts";
import type { EmailContent } from "../layout.ts";

export interface ReviewDecisionRecordedEmail {
  readonly batchTitle: string;
  readonly comment: string | null;
  readonly decision: "approved" | "changesRequested";
  readonly kind: "reviewDecisionRecorded";
  readonly postPreview: string;
  readonly reviewDashboardUrl: string;
  readonly reviewerName: string;
  readonly workspaceName: string;
}

const MAX_COMMENT_PREVIEW_LENGTH = 300;
const MAX_POST_PREVIEW_LENGTH = 120;
const MAX_REVIEWER_NAME_LENGTH = 80;

const workspaceLabel = (workspaceName: string): string =>
  plainMailText(workspaceName, 80) || "your workspace";

/** Sent to workspace owners when a reviewer approves a post or requests changes on a review link. */
export const reviewDecisionRecorded = (
  email: ReviewDecisionRecordedEmail
): EmailContent => {
  const workspaceName = workspaceLabel(email.workspaceName);
  const batchTitle = plainMailText(email.batchTitle, 80) || "Untitled";

  const reviewerName =
    plainMailText(email.reviewerName, MAX_REVIEWER_NAME_LENGTH) || "A reviewer";

  const postPreview = plainMailText(email.postPreview, MAX_POST_PREVIEW_LENGTH);
  const rawComment = email.comment?.trim() ?? "";

  const commentPreview =
    rawComment.length > 0
      ? plainMailText(rawComment, MAX_COMMENT_PREVIEW_LENGTH)
      : "";

  const isCommentTruncated = rawComment.length > MAX_COMMENT_PREVIEW_LENGTH;
  const isApproved = email.decision === "approved";
  const decisionText = isApproved ? "Approved" : "Changes requested";

  const heading = isApproved
    ? `${reviewerName} approved a post`
    : `${reviewerName} requested changes`;

  const subject = isApproved
    ? `Review approved in ${workspaceName}`
    : `Changes requested in ${workspaceName}`;

  const preview =
    commentPreview.length > 0
      ? `${reviewerName}: ${commentPreview}`
      : `${reviewerName} marked a post as ${decisionText.toLowerCase()} in ${batchTitle}.`;

  return {
    blocks: [
      paragraph(
        isApproved
          ? "A client approved a post from your review link. Open Peal to schedule or publish it."
          : "A client requested changes on a post from your review link. Open Peal to read their feedback and update the draft."
      ),
      details([
        { label: "Batch", value: batchTitle },
        ...(postPreview === "" ? [] : [{ label: "Post", value: postPreview }]),
        { label: "Decision", value: decisionText },
        { label: "Reviewer", value: reviewerName },
        ...(commentPreview === ""
          ? []
          : [{ label: "Comment", value: commentPreview }]),
        { label: "Workspace", value: workspaceName },
      ]),
      ...(isCommentTruncated
        ? [note("Open Peal to read the full comment.")]
        : []),
      action({ label: "View feedback", url: email.reviewDashboardUrl }),
    ],
    heading,
    preview,
    subject,
  };
};
