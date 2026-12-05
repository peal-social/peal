import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type { PostId } from "peal-domain-shared/Post.id";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** What every fact names: the event it comes from, where and when. Ids, codes and instants only. */
interface Told {
  /** The told event's `<stream>:<seq>`: told twice, each model acts once. */
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly occurredAt: DateTime.Utc;
}

/** A post on one of its social accounts. */
export interface OnSocialAccount {
  readonly targetId: PostTargetId;
  readonly socialAccountId: SocialAccountId;
}

/** One settled target of a finished post, as `post.finished` reports it. */
export interface FinishedTarget {
  readonly targetId: PostTargetId;
  readonly socialAccountId: SocialAccountId;
  readonly status: "published" | "failed" | "unconfirmed" | "cancelled";
  readonly failureReason: string | null;
  readonly permalink: string | null;
}

/** Who decided in a post's review, by kind only: never a visitor's name. */
export type Party = "member" | "visitor" | "application";

/**
 * A fact of a post, or of a rule that makes posts, as the other models
 * hear it (besides a round's settlement, which `Webhooks`, `Notices` and
 * `Watching` tell):
 *
 * - `Scheduled`, `Unscheduled`, `Cancelled`: the post got a time, lost
 *   it, or was cancelled whole, with its social accounts.
 * - `ApprovalRequested`, `Approved`, `ChangesRequested`: its review, with
 *   who asked (`requestedBy`) and who decided (`decidedBy`, a member's id,
 *   null for a visitor or an application), so the asker hears and the one
 *   who decided does not.
 * - `Commented`: someone commented in its review.
 * - `Live`, `Unconfirmed`: a round settled published, or may have gone out
 *   (for the author's notice; the webhook is `Webhooks`').
 * - `Unpublished`, `UnpublishFailed`, `Edited`, `EditFailed`: a change to
 *   a live post on one social account.
 * - `RecyclingEnded`, `FeedStopped`, `FollowUpRuleStopped`: a rule or a
 *   feed stopped by itself (a member's own stop is not told).
 */
export type Fact =
  | (Told & {
      readonly _tag: "Scheduled";
      readonly postId: PostId;
      readonly scheduledAt: DateTime.Utc;
      readonly timeZone: string;
      readonly targets: ReadonlyArray<OnSocialAccount>;
    })
  | (Told & {
      readonly _tag: "Unscheduled";
      readonly postId: PostId;
      readonly targets: ReadonlyArray<OnSocialAccount>;
    })
  | (Told & {
      readonly _tag: "Cancelled";
      readonly postId: PostId;
      readonly targets: ReadonlyArray<OnSocialAccount>;
    })
  | (Told & {
      readonly _tag: "ApprovalRequested";
      readonly postId: PostId;
      readonly scheduledAt: DateTime.Utc;
      readonly authorId: UserId | null;
      readonly requestedBy: UserId;
      readonly targets: ReadonlyArray<OnSocialAccount>;
    })
  | (Told & {
      readonly _tag: "Approved";
      readonly postId: PostId;
      readonly by: Party;
      readonly decidedBy: UserId | null;
      readonly late: boolean;
      readonly authorId: UserId | null;
      readonly targets: ReadonlyArray<OnSocialAccount>;
    })
  | (Told & {
      readonly _tag: "ChangesRequested";
      readonly postId: PostId;
      readonly by: Party;
      readonly decidedBy: UserId | null;
      readonly authorId: UserId | null;
      readonly targets: ReadonlyArray<OnSocialAccount>;
    })
  | (Told & {
      readonly _tag: "Commented";
      readonly postId: PostId;
      readonly by: Party;
      readonly commenter: UserId | null;
      readonly authorId: UserId | null;
    })
  | (Told & {
      readonly _tag: "Finished";
      readonly postId: PostId;
      readonly outcome: string;
      readonly round: number;
      readonly targets: ReadonlyArray<FinishedTarget>;
    })
  | (Told & {
      readonly _tag: "Live";
      readonly postId: PostId;
      readonly authorId: UserId | null;
      readonly target: OnSocialAccount;
      readonly round: number;
    })
  | (Told & {
      readonly _tag: "Unconfirmed";
      readonly postId: PostId;
      readonly authorId: UserId | null;
      readonly target: OnSocialAccount;
      readonly round: number;
    })
  | (Told & {
      readonly _tag: "Unpublished";
      readonly postId: PostId;
      readonly target: OnSocialAccount;
      readonly alreadyGone: boolean;
    })
  | (Told & {
      readonly _tag: "UnpublishFailed";
      readonly postId: PostId;
      readonly target: OnSocialAccount;
      readonly code: string;
    })
  | (Told & {
      readonly _tag: "Edited";
      readonly postId: PostId;
      readonly target: OnSocialAccount;
      readonly part: number;
    })
  | (Told & {
      readonly _tag: "EditFailed";
      readonly postId: PostId;
      readonly target: OnSocialAccount;
      readonly code: string;
      readonly part: number;
    })
  | (Told & {
      readonly _tag: "RecyclingEnded";
      readonly ruleId: string;
      readonly sourcePostId: PostId;
      readonly reason: string;
    })
  | (Told & { readonly _tag: "FeedStopped"; readonly feedId: string; readonly reason: string })
  | (Told & {
      readonly _tag: "FollowUpRuleStopped";
      readonly ruleId: string;
      readonly reason: string;
    });

/**
 * The models that hear of a post's and a rule's facts: the workspace's
 * webhook endpoints and members' notices, and, for a post taken off its
 * platform, the inbox (which stops reading its comments) and analytics
 * (which stops counting it). The server sends each model's command under
 * an id made from `eventId`, so a second telling acts once. A port.
 */
export class Announcements extends Context.Service<
  Announcements,
  { readonly announce: (fact: Fact) => Effect.Effect<void> }
>()("Peal/Publishing/Announcements") {}
