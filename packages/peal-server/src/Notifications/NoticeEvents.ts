import * as Option from "effect/Option";
import type { Kind } from "peal-domain-notifications/Notice/Kind";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { NoticeChannel, NoticeEvent } from "peal-emails";

type GenerationFailure = NonNullable<
  Extract<Kind, { readonly _tag: "VideoGenerationEnded" }>["reason"]
>;

/**
 * What the email of a notice names of a social account: its platform and
 * handle, read when the email is written; none when it is gone, or when
 * the account system does not say (the handle is the social accounts
 * model's personal data, and its internal Api serves none yet).
 */
export type NameOf = (socialAccountId: SocialAccountId) => Option.Option<NoticeChannel>;

// An account the email must name and that is gone: its platform is not
// known either, and the template says so with empty words.
const orUnnamed = (channel: Option.Option<NoticeChannel>): NoticeChannel =>
  Option.getOrElse(channel, () => ({ handle: "", platform: "" }));

// The templates' words for a generation that failed: the source it could
// not read is an image for a video, a file for a slide video.
const videoReason = (
  reason: GenerationFailure | null,
): Extract<NoticeEvent, { _tag: "VideoGenerationEnded" }>["reason"] =>
  Option.fromNullOr(reason === "sourceUnavailable" ? "imageUnavailable" : reason);
const slideshowReason = (
  reason: GenerationFailure | null,
): Extract<NoticeEvent, { _tag: "SlideshowEnded" }>["reason"] =>
  Option.fromNullOr(reason === "sourceUnavailable" ? "mediaUnavailable" : reason);

/**
 * A notice's kind as `peal-emails` writes it, with what the other models
 * hold now; none for a kind its templates have no words for (a month's
 * posts used up, the assistant's spend cap), which the email leaves out.
 * The renamed kinds go back to the templates' names: `PostRejected` is
 * `PostChangesRequested`, `SocialAccountReconnect*` is `ChannelReconnect*`,
 * `SpendCapUsed` of `x` is `XSpendCeiling`.
 */
export const eventOf = (kind: Kind, nameOf: NameOf): Option.Option<NoticeEvent> => {
  const channelOf = (socialAccountId: SocialAccountId | null) =>
    socialAccountId === null ? Option.none() : nameOf(socialAccountId);
  switch (kind._tag) {
    case "PostPublished":
      return Option.some({
        _tag: "PostPublished",
        postId: kind.postId,
        channel: channelOf(kind.socialAccountId),
        permalink: Option.none(),
      });
    case "PostFailed":
      return Option.some({
        _tag: "PostFailed",
        postId: kind.postId,
        channel: channelOf(kind.socialAccountId),
        reason: kind.reason,
        ...(kind.notSent === undefined ? {} : { notSent: kind.notSent }),
      });
    case "PostUnconfirmed":
      return Option.some({
        _tag: "PostUnconfirmed",
        postId: kind.postId,
        channel: channelOf(kind.socialAccountId),
      });
    case "PostApprovalRequested":
      return Option.some({
        _tag: "PostApprovalRequested",
        postId: kind.postId,
        scheduledAt: kind.scheduledAt,
      });
    case "PostApproved":
      return Option.some({
        _tag: "PostApproved",
        postId: kind.postId,
        by: kind.by,
        late: kind.late,
      });
    case "PostRejected":
      return Option.some({ _tag: "PostChangesRequested", postId: kind.postId, by: kind.by });
    case "PostCommented":
      return Option.some({ _tag: "PostCommented", postId: kind.postId, by: kind.by });
    case "CommentsReceived":
      return Option.some({
        _tag: "CommentsReceived",
        postId: kind.postId,
        threadId: kind.threadId,
        count: kind.count,
      });
    case "MessagesReceived":
      return Option.some({
        _tag: "MessagesReceived",
        channel: orUnnamed(channelOf(kind.socialAccountId)),
        conversationId: kind.conversationId,
        count: kind.count,
      });
    case "MessagesTurnedOff":
      return Option.some({
        _tag: "MessagesTurnedOff",
        channel: orUnnamed(channelOf(kind.socialAccountId)),
      });
    case "SocialAccountReconnectRequired":
      return Option.some({
        _tag: "ChannelReconnectRequired",
        channel: orUnnamed(channelOf(kind.socialAccountId)),
      });
    case "SocialAccountReconnectSoon":
      return Option.some({
        _tag: "ChannelReconnectSoon",
        channel: orUnnamed(channelOf(kind.socialAccountId)),
        expiresAt: kind.expiresAt,
      });
    case "SubscriptionStarted":
      return Option.some({
        _tag: "SubscriptionStarted",
        plan: kind.plan,
        interval: kind.interval,
        price: kind.price,
        startedAt: kind.startedAt,
        trialEnd: Option.fromNullOr(kind.trialEnd),
        ...(kind.reference === undefined ? {} : { reference: kind.reference }),
        ...(kind.rates === undefined
          ? {}
          : {
              rates: {
                freeAccounts: kind.rates.freeSocialAccounts,
                bands: kind.rates.bands,
                currency: kind.rates.currency,
              },
            }),
      });
    case "TrialEnding":
      return Option.some({
        _tag: "TrialEnding",
        plan: kind.plan,
        endsAt: kind.endsAt,
        over: kind.over.map((excess) => ({
          limit: excess.limit === "socialAccounts" ? ("channels" as const) : excess.limit,
          allowed: excess.allowed,
          used: excess.used,
        })),
      });
    case "PaymentMethodNeeded":
      return Option.some({
        _tag: "PaymentMethodNeeded",
        accounts: kind.socialAccounts,
        allowed: kind.allowed,
        graceUntil: kind.graceUntil,
      });
    case "PlansRetiring":
      return Option.some({ _tag: "PlansRetiring", plan: kind.plan, endsAt: kind.endsAt });
    case "AllowanceReached":
      return kind.meter === "posts"
        ? Option.none()
        : Option.some({
            _tag: "AllowanceReached",
            meter: kind.meter,
            allowed: kind.allowed,
            resetsAt: kind.resetsAt,
          });
    case "SpendCapUsed":
      return kind.group === "x"
        ? Option.some({
            _tag: "XSpendCeiling",
            ceiling: kind.cap,
            percent: kind.percent,
            resetsAt: kind.resetsAt,
          })
        : Option.none();
    case "SubscriptionRenewing":
      return Option.some({
        _tag: "SubscriptionRenewing",
        plan: kind.plan,
        price: kind.price,
        renewsAt: kind.renewsAt,
        ...(kind.reference === undefined ? {} : { reference: kind.reference }),
      });
    case "SubscriptionCancelled":
      return Option.some({ _tag: "SubscriptionCancelled", plan: kind.plan, endsAt: kind.endsAt });
    case "SubscriptionWithdrawn":
      return Option.some({
        _tag: "SubscriptionWithdrawn",
        plan: kind.plan,
        refunded: kind.refunded,
        withdrawnAt: kind.withdrawnAt,
      });
    // The endpoint's address may hold a secret: the email names it by its host, else its id.
    case "WebhookEndpointDisabled":
      return Option.some({
        _tag: "WebhookEndpointDisabled",
        endpointId: kind.endpointId,
        host: kind.host ?? kind.endpointId,
        reason: kind.reason,
      });
    case "WebhookDeliveriesFailing":
      return Option.some({
        _tag: "WebhookDeliveriesFailing",
        endpointId: kind.endpointId,
        host: kind.host ?? kind.endpointId,
      });
    case "RecyclingEnded":
      return Option.some({
        _tag: "RecyclingEnded",
        ruleId: kind.ruleId,
        sourcePostId: kind.sourcePostId,
        reason: kind.reason,
      });
    case "FeedStopped":
      return Option.some({ _tag: "FeedStopped", feedId: kind.feedId, reason: kind.reason });
    case "FollowUpsNotSent":
      return Option.some({
        _tag: "FollowUpsNotSent",
        ruleId: kind.ruleId,
        count: kind.count,
        reasons: kind.reasons,
      });
    case "FollowUpRuleStopped":
      return Option.some({ _tag: "FollowUpRuleStopped", ruleId: kind.ruleId, reason: kind.reason });
    case "CommentRuleStopped":
      return Option.some({ _tag: "CommentRuleStopped", ruleId: kind.ruleId, reason: kind.reason });
    case "VideoGenerationEnded":
      return Option.some({
        _tag: "VideoGenerationEnded",
        generationId: kind.generationId,
        mediaId: Option.fromNullOr(kind.mediaId),
        outcome: kind.outcome,
        reason: videoReason(kind.reason),
      });
    case "SlideshowEnded":
      return Option.some({
        _tag: "SlideshowEnded",
        slideshowId: kind.slideshowId,
        mediaId: Option.fromNullOr(kind.mediaId),
        outcome: kind.outcome,
        reason: slideshowReason(kind.reason),
      });
    case "AdConnectionReconnectRequired":
      return Option.some({ _tag: "AdConnectionReconnectRequired", network: kind.network });
    case "AdBoostChanged":
      return Option.some({
        _tag: "AdBoostChanged",
        boostId: kind.boostId,
        postId: kind.postId,
        budget: kind.budget,
        budgetDigits: kind.budgetDigits,
        change: kind.change,
        endsAt: kind.endsAt,
        reason: Option.fromNullOr(kind.reason),
      });
  }
};

/**
 * A thread's or a conversation's id as the web app's address carries it:
 * base64url without padding, as each holds a slash a path segment cannot
 * (the web app's `threadSegmentOf` and `conversationSegmentOf`).
 */
const segmentOf = (id: string): string => Buffer.from(id, "utf8").toString("base64url");

/** The web app's page an email about `kind` opens, in `workspaceId`, as the former server named them. */
export const pageOf = (kind: Kind, workspaceId: WorkspaceId): string => {
  const at = `/${workspaceId}`;
  switch (kind._tag) {
    case "PostPublished":
    case "PostFailed":
    case "PostUnconfirmed":
    case "PostApprovalRequested":
    case "PostApproved":
    case "PostRejected":
    case "PostCommented":
    case "AdBoostChanged":
      return `${at}/posts/${kind.postId}`;
    case "CommentsReceived":
      return `${at}/inbox/${segmentOf(kind.threadId)}`;
    case "MessagesReceived":
      return `${at}/inbox/messages/${segmentOf(kind.conversationId)}`;
    case "MessagesTurnedOff":
      return `${at}/settings/messages`;
    case "SocialAccountReconnectRequired":
    case "SocialAccountReconnectSoon":
      return `${at}/channels`;
    case "SubscriptionStarted":
    case "TrialEnding":
    case "PaymentMethodNeeded":
    case "PlansRetiring":
    case "AllowanceReached":
    case "SpendCapUsed":
    case "SubscriptionRenewing":
    case "SubscriptionCancelled":
    case "SubscriptionWithdrawn":
      return `${at}/billing`;
    case "WebhookEndpointDisabled":
    case "WebhookDeliveriesFailing":
      return `${at}/settings/webhooks`;
    case "RecyclingEnded":
      return `${at}/settings/recycling?rule=${kind.ruleId}`;
    case "FeedStopped":
      return `${at}/settings/feeds?feed=${kind.feedId}`;
    case "FollowUpsNotSent":
    case "FollowUpRuleStopped":
      return `${at}/settings/follow-ups?rule=${kind.ruleId}`;
    case "CommentRuleStopped":
      return `${at}/settings/comment-rules`;
    case "VideoGenerationEnded":
    case "SlideshowEnded":
      return `${at}/media`;
    case "AdConnectionReconnectRequired":
      return `${at}/ads`;
  }
};
