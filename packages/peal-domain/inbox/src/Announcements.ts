import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type { PostId } from "peal-domain-shared/Post.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { MentionPlatform } from "./Mention/MentionStore.ts";

/** What every fact names: the event it comes from, where and when. Ids, codes and instants only. */
interface Told {
  /** The told event's `<stream>:<seq>`: told twice, each model acts once. */
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly occurredAt: DateTime.Utc;
  readonly socialAccountId: SocialAccountId;
}

/**
 * A fact of the inbox, as the other models hear it. Never what a comment,
 * a review or a message says, nor who wrote it:
 *
 * - `CommentsReceived`: a read of a post's thread found comments for the
 *   first time (`commentIds`, in the thread's order).
 * - `CommentReplied`: a reply to a comment went out.
 * - `ReviewReplied`: a reply to a review went out.
 * - `MessageSent`: a direct message went out.
 * - `MessagesTurnedOff`: the social account's direct messages were turned
 *   off by the platform (its grant withdrawn), and what was kept is gone.
 * - `CommentRuleStopped`: a rule that answers comments stopped by itself.
 */
export type Fact =
  | (Told & {
      readonly _tag: "CommentsReceived";
      readonly threadId: string;
      readonly postId: PostId | null;
      readonly commentIds: ReadonlyArray<string>;
    })
  | (Told & {
      readonly _tag: "CommentReplied";
      readonly threadId: string;
      readonly postId: PostId | null;
      readonly commentId: string;
      readonly replyId: string;
      readonly permalink: string | null;
    })
  | (Told & {
      readonly _tag: "ReviewsReceived";
      readonly reviewIds: ReadonlyArray<string>;
    })
  | (Told & { readonly _tag: "ReviewReplied"; readonly reviewId: string; readonly replyId: string })
  | (Told & {
      readonly _tag: "MentionReceived";
      readonly platform: MentionPlatform;
      readonly mentionId: string;
      readonly mediaId: string | null;
      readonly commentId: string | null;
    })
  | (Told & {
      readonly _tag: "MessageReceived";
      readonly conversationId: string;
      readonly messageId: string;
    })
  | (Told & {
      readonly _tag: "MessageSent";
      readonly conversationId: string;
      readonly messageId: string;
    })
  | (Told & {
      readonly _tag: "MessageDelivered";
      readonly conversationId: string;
      readonly messageId: string;
    })
  | (Told & {
      readonly _tag: "MessageRead";
      readonly conversationId: string;
      readonly messageId: string;
    })
  | (Told & {
      readonly _tag: "MessageFailed";
      readonly conversationId: string;
      readonly messageId: string;
      readonly reason: string;
    })
  | (Told & { readonly _tag: "MessagesTurnedOff" })
  | (Omit<Told, "socialAccountId"> & {
      readonly _tag: "CommentRuleStopped";
      readonly ruleId: string;
      readonly reason: string;
    });

/**
 * The models that hear of the inbox's facts: the workspace's webhook
 * endpoints and its members' notices. The server sends each model's
 * command under an id made from `eventId`, so a second telling acts once.
 * A port.
 */
export class Announcements extends Context.Service<
  Announcements,
  { readonly announce: (fact: Fact) => Effect.Effect<void> }
>()("Peal/Inbox/Announcements") {}
