import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { DmRichPayload } from "peal-domain-inbox/Automation/Actions";
import type { Author } from "peal-domain-inbox/Comment/CommentStore";
import { FailureReason } from "peal-domain-inbox/Comment/Reply";
import type { Participant } from "peal-domain-inbox/Conversation/ConversationStore";
import type {
  InboundAttachment,
  MessageAttachmentType,
  MessageButton,
  MessageCard,
  MessageTemplate,
  QuickReply,
} from "peal-domain-inbox/Conversation/RichPayload";
import type { MentionKind } from "peal-domain-inbox/Mention/MentionStore";
import type {
  ModerationAction,
  PinAction,
  Platform,
  ReactionAction,
} from "peal-domain-inbox/Platform";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { Secret } from "../SocialAccounts/TokenVault.ts";

/**
 * The platform refused a call, nothing having gone out: the reason the
 * inbox records (`windowClosed`, `commentGone`, `rateLimited`, ...).
 */
export class InboxRefused extends Schema.TaggedError<
  InboxRefused,
  { readonly brand: unique symbol }
>()("InboxRefused", {
  reason: FailureReason,
}) {}

/** How a call that may have sent something ended. */
export type Sending =
  | { readonly _tag: "Sent"; readonly platformReplyId: string; readonly permalink: string | null }
  | {
      readonly _tag: "Unconfirmed";
      readonly reason: "noResponse" | "interrupted" | "adapterFailure";
    };

/** A read the platform put off (down, or slowing the social account), until `until` if it said. */
export interface PutOff {
  readonly _tag: "PutOff";
  readonly until: DateTime.Utc | null;
}

/** A comment as an adapter read it, cleaned and bounded. */
export interface ReadComment {
  readonly platformCommentId: string;
  readonly parentId: string | null;
  readonly author: Author | null;
  readonly fromSocialAccount: boolean;
  readonly text: string;
  readonly permalink: string | null;
  readonly writtenAt: DateTime.Utc;
}

export type CommentsRead =
  | {
      readonly _tag: "Read";
      readonly complete: boolean;
      readonly comments: ReadonlyArray<ReadComment>;
      /** The platform's bound on keeping what it gave without reading it again. */
      readonly refreshBy: DateTime.Utc | null;
    }
  | { readonly _tag: "Missing" }
  | PutOff;

export interface ReadReview {
  readonly platformReviewId: string;
  readonly reviewer: string | null;
  readonly stars: number | null;
  readonly recommendationType?: "positive" | "negative" | null;
  readonly text: string;
  readonly photos: number;
  readonly updatedAt: DateTime.Utc;
  readonly locationReply: string | null;
}

export type ReviewsRead =
  | {
      readonly _tag: "Read";
      readonly complete: boolean;
      readonly reviews: ReadonlyArray<ReadReview>;
    }
  | PutOff;

/** A public mention or tag of a social account as an adapter read it. */
export interface ReadMention {
  readonly platformMentionId: string;
  readonly kind: MentionKind;
  readonly mediaId: string | null;
  readonly commentId: string | null;
  readonly author: Author | null;
  readonly text: string;
  readonly permalink: string | null;
  readonly mentionedAt: DateTime.Utc;
}

export type MentionsRead =
  | {
      readonly _tag: "Read";
      readonly complete: boolean;
      readonly mentions: ReadonlyArray<ReadMention>;
    }
  | PutOff;

export interface ReadConversation {
  readonly platformConversationId: string;
  readonly participants: ReadonlyArray<Participant>;
  readonly request: boolean;
  readonly revision: string | null;
  readonly complete: boolean;
  readonly messages: ReadonlyArray<{
    readonly platformMessageId: string;
    readonly fromSocialAccount: boolean;
    readonly senderId: string | null;
    readonly text: string;
    readonly sentAt: DateTime.Utc;
    readonly files: number;
    /** Optional Instagram Story trigger classification (`story_reply` or `story_mention`). */
    readonly triggerKind?: "story_reply" | "story_mention";
    readonly attachments?: ReadonlyArray<InboundAttachment>;
  }>;
  readonly deleted: ReadonlyArray<string>;
}

export type MessagesRead =
  | {
      readonly _tag: "Read";
      readonly listedWhole: boolean;
      readonly conversations: ReadonlyArray<ReadConversation>;
    }
  | PutOff
  | { readonly _tag: "Ungranted" };

/** What every call is given: the token in force, inside the social account's gate. */
export interface Granted {
  readonly secret: Secret;
}

/** A call that sends, shared by every run of it: what the adapter derives anything it sends from. */
export interface Keyed extends Granted {
  readonly text: string;
  readonly idempotencyKey: string;
  readonly startedAt: DateTime.Utc;
}

/** A comment's id on the platform (plus optional parent post id for platforms that require it, e.g. TikTok). */
interface OnComment {
  readonly platformCommentId: string;
  readonly platformPostId?: string;
}

/** Comments under the social account's posts, and the account's public replies to them. */
export interface CommentCalls {
  readonly read: (
    call: Granted & { readonly platformPostId: string },
  ) => Effect.Effect<CommentsRead, InboxRefused>;
  readonly reply: (
    call: Keyed & OnComment & { readonly attachmentUrl?: string },
  ) => Effect.Effect<Sending, InboxRefused>;
  readonly findReply: (call: Keyed & OnComment) => Effect.Effect<Sending, InboxRefused>;
  readonly comment?: (
    call: Keyed & { readonly platformPostId: string; readonly attachmentUrl?: string },
  ) => Effect.Effect<Sending, InboxRefused>;
  readonly findComment?: (
    call: Keyed & { readonly platformPostId: string },
  ) => Effect.Effect<Sending, InboxRefused>;
}

/** A location's reviews, and its one reply to each. */
export interface ReviewCalls {
  readonly read: (call: Granted) => Effect.Effect<ReviewsRead, InboxRefused>;
  readonly reply: (
    call: Keyed & { readonly platformReviewId: string },
  ) => Effect.Effect<Sending, InboxRefused>;
  readonly findReply: (
    call: Granted & { readonly platformReviewId: string; readonly text: string },
  ) => Effect.Effect<"Shown" | "NotShown" | "Unknown">;
  /**
   * Deletes the location's reply to a review (Google keeps one a review, so
   * a second call changes nothing more). Absent where the platform has no
   * such call: a withdrawal is then refused before any call.
   */
  readonly deleteReply?: (
    call: Granted & { readonly platformReviewId: string },
  ) => Effect.Effect<void, InboxRefused>;
}

/** An outbound attachment resolved to a public/signed HTTPS URL ready for platform delivery. */
export interface ResolvedOutgoingAttachment {
  readonly type: MessageAttachmentType;
  readonly url: string;
  readonly mimeType?: string;
  readonly filename?: string;
}

/** Direct messages: the conversations, and the account's messages in them. */
export interface MessageCalls {
  readonly read: (
    call: Granted & { readonly revisions: ReadonlyMap<string, string | null> },
  ) => Effect.Effect<MessagesRead, InboxRefused>;
  /** `humanAgent`: whether the model let the message go under Meta's Human Agent tag (a person in their own session). */
  readonly send: (
    call: Keyed & {
      readonly platformConversationId: string;
      readonly humanAgent?: boolean;
      readonly dmPayload?: DmRichPayload;
      readonly attachments?: ReadonlyArray<ResolvedOutgoingAttachment>;
      readonly buttons?: ReadonlyArray<MessageButton>;
      readonly quickReplies?: ReadonlyArray<QuickReply>;
      readonly cards?: ReadonlyArray<MessageCard>;
      readonly template?: MessageTemplate;
    },
  ) => Effect.Effect<Sending, InboxRefused>;
  readonly find: (
    call: Keyed & { readonly platformConversationId: string },
  ) => Effect.Effect<Sending, InboxRefused>;
  /** Starts or resolves an outbound conversation on platforms that allow initiating DMs. */
  readonly openConversation?: (
    call: Granted & {
      readonly participantId?: string;
      readonly participantUsername?: string;
    },
  ) => Effect.Effect<
    { readonly platformConversationId: string; readonly participant: Participant },
    InboxRefused
  >;
  /** Accepts a message request on the platform where supported. */
  readonly acceptRequest?: (
    call: Granted & { readonly platformConversationId: string },
  ) => Effect.Effect<void, InboxRefused>;
  /** Sends a typing indicator (`active: true` -> typing on, `false` -> typing off). */
  readonly sendTyping?: (
    call: Granted & { readonly platformConversationId: string; readonly active: boolean },
  ) => Effect.Effect<void, InboxRefused>;
  /** Adds or removes an emoji reaction on a direct message where supported. */
  readonly react?: (
    call: Granted & {
      readonly platformConversationId: string;
      readonly platformMessageId: string;
      readonly action: "add" | "remove";
      readonly emoji?: string;
    },
  ) => Effect.Effect<void, InboxRefused>;
  /** Edits an existing direct message's text in place where supported. */
  readonly editMessage?: (
    call: Granted & {
      readonly platformConversationId: string;
      readonly platformMessageId: string;
      readonly text: string;
    },
  ) => Effect.Effect<void, InboxRefused>;
  /** Deletes / unsends a direct message where supported. */
  readonly deleteMessage?: (
    call: Granted & {
      readonly platformConversationId: string;
      readonly platformMessageId: string;
    },
  ) => Effect.Effect<void, InboxRefused>;
  /** Passes or takes thread control via Meta Handover Protocol. */
  readonly threadControl?: (
    call: Granted & {
      readonly platformConversationId: string;
      readonly action: "pass" | "take";
      readonly targetAppId?: string;
      readonly metadata?: string;
    },
  ) => Effect.Effect<void, InboxRefused>;
  /** Resolves an inbound message's attachment metadata & download URL on demand from the platform. */
  readonly getAttachment?: (
    call: Granted & {
      readonly platformConversationId: string;
      readonly platformMessageId: string;
      readonly index: number;
    },
  ) => Effect.Effect<InboundAttachment | null, InboxRefused>;
  /**
   * Asks the platform to tell the server of the account's messages (Meta's
   * webhook subscription), which it may drop: the messages sweep asks once
   * a day per account. Absent where the platform tells nothing.
   */
  readonly follow?: (
    call: Granted & { readonly socialAccountId?: SocialAccountId },
  ) => Effect.Effect<void, InboxRefused>;
  /** Asks the platform to stop telling: once the account's messages are off. A state; done twice changes nothing. */
  readonly unfollow?: (call: Granted) => Effect.Effect<void, InboxRefused>;
}

/** A private reply: a message to a comment's author, made from the comment. */
export interface PrivateReplyCalls {
  readonly send: (
    call: Keyed & OnComment & { readonly dmPayload?: DmRichPayload },
  ) => Effect.Effect<Sending, InboxRefused>;
  readonly find: (call: Keyed & OnComment) => Effect.Effect<Sending, InboxRefused>;
}

/** Public brand mentions and tags (Instagram, Facebook Pages, LinkedIn Organization Pages). */
export interface MentionCalls {
  readonly read: (call: Granted) => Effect.Effect<MentionsRead, InboxRefused>;
  readonly reply: (
    call: Keyed & { readonly mediaId: string | null; readonly commentId: string | null },
  ) => Effect.Effect<Sending, InboxRefused>;
}

/** A Messenger custom label belonging to a Facebook Page. */
export interface ReadLabel {
  readonly id: string;
  readonly name: string;
}

/** Facebook Messenger Page custom labels (unsupported on all other platforms). */
export interface LabelCalls {
  readonly listLabels: (call: Granted) => Effect.Effect<ReadonlyArray<ReadLabel>, InboxRefused>;
  readonly createLabel: (
    call: Granted & { readonly name: string },
  ) => Effect.Effect<ReadLabel, InboxRefused>;
  readonly deleteLabel: (
    call: Granted & { readonly labelId: string },
  ) => Effect.Effect<void, InboxRefused>;
  readonly listConversationLabels: (
    call: Granted & { readonly psid: string },
  ) => Effect.Effect<ReadonlyArray<ReadLabel>, InboxRefused>;
  readonly assignLabel: (
    call: Granted & { readonly labelId: string; readonly psid: string },
  ) => Effect.Effect<void, InboxRefused>;
  readonly removeLabel: (
    call: Granted & { readonly labelId: string; readonly psid: string },
  ) => Effect.Effect<void, InboxRefused>;
}

/**
 * One platform as the inbox speaks to it, each call inside the social
 * account's gate. Each kind of call is there only where the platform has
 * it (comments, reviews, messages, private replies, moderation): a
 * platform without one leaves it out, never answers it "not supported",
 * and the inbox refuses before any call (`Standings` reads which kinds an
 * adapter has). Every `find…` call is asked for a call a run began and
 * never saw end: it must never send blindly, and answers `InboxRefused`
 * only on proof nothing was made.
 */
export interface InboxAdapter {
  readonly comments?: CommentCalls;
  readonly reviews?: ReviewCalls;
  readonly mentions?: MentionCalls;
  readonly labels?: LabelCalls;
  readonly messages?: MessageCalls;
  readonly privateReplies?: PrivateReplyCalls;
  /**
   * Hides someone's comment under the social account's post, shows it
   * again, or deletes it: a state on the platform, so a second call changes
   * nothing more. A delete of a comment the platform no longer has is done;
   * a hide of one is `commentGone`. Absent where the platform's adapter has
   * no such call: the inbox then offers no moderation there.
   */
  readonly moderate?: (
    call: Granted & OnComment & { readonly action: ModerationAction },
  ) => Effect.Effect<void, InboxRefused>;
  /** Likes or unlikes a comment (idempotent). Absent where the platform does not support it. */
  readonly likeComment?: (
    call: Granted & OnComment & { readonly action: ReactionAction },
  ) => Effect.Effect<void, InboxRefused>;
  /** Likes or unlikes a post (idempotent). Absent where the platform does not support it. */
  readonly likePost?: (
    call: Granted & { readonly platformPostId: string; readonly action: ReactionAction },
  ) => Effect.Effect<void, InboxRefused>;
  /** Pins or unpins a top-level comment (TikTok Business). Absent where the platform does not support it. */
  readonly pinComment?: (
    call: Granted & OnComment & { readonly action: PinAction },
  ) => Effect.Effect<void, InboxRefused>;
  /** Checks whether `platformUserId` follows this social account (Instagram). Absent where unsupported. */
  readonly checkFollower?: (
    call: Granted & { readonly platformUserId: string },
  ) => Effect.Effect<boolean, InboxRefused>;
}

/** The inbox's adapters, by platform. */
export class InboxPlatforms extends Context.Service<
  InboxPlatforms,
  { readonly of: (platform: Platform) => InboxAdapter | undefined }
>()("Peal/Inbox/InboxPlatforms") {}

/** The registry with these adapters. */
export const inboxAdaptersOf = (adapters: Partial<Record<Platform, InboxAdapter>>) =>
  Layer.succeed(InboxPlatforms, { of: (platform) => adapters[platform] });

/** No adapter at all: what a server runs until the platforms are ported. */
export const NoInboxPlatforms = inboxAdaptersOf({});
