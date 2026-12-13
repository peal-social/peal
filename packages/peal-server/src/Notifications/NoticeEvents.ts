import * as Match from "effect/Match";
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
  return Match.value(kind).pipe(
    Match.withReturnType<Option.Option<NoticeEvent>>(),
    Match.tagsExhaustive({
      PostPublished: (k) =>
        Option.some({
          _tag: "PostPublished",
          postId: k.postId,
          channel: channelOf(k.socialAccountId),
          permalink: Option.none(),
        }),
      PostFailed: (k) =>
        Option.some({
          _tag: "PostFailed",
          postId: k.postId,
          channel: channelOf(k.socialAccountId),
          reason: k.reason,
          ...(k.notSent === undefined ? {} : { notSent: k.notSent }),
        }),
      PostUnconfirmed: (k) =>
        Option.some({
          _tag: "PostUnconfirmed",
          postId: k.postId,
          channel: channelOf(k.socialAccountId),
        }),
      PostApprovalRequested: (k) =>
        Option.some({
          _tag: "PostApprovalRequested",
          postId: k.postId,
          scheduledAt: k.scheduledAt,
        }),
      PostApproved: (k) =>
        Option.some({
          _tag: "PostApproved",
          postId: k.postId,
          by: k.by,
          late: k.late,
        }),
      PostRejected: (k) =>
        Option.some({ _tag: "PostChangesRequested", postId: k.postId, by: k.by }),
      PostCommented: (k) => Option.some({ _tag: "PostCommented", postId: k.postId, by: k.by }),
      CommentsReceived: (k) =>
        Option.some({
          _tag: "CommentsReceived",
          postId: k.postId,
          threadId: k.threadId,
          count: k.count,
        }),
      MessagesReceived: (k) =>
        Option.some({
          _tag: "MessagesReceived",
          channel: orUnnamed(channelOf(k.socialAccountId)),
          conversationId: k.conversationId,
          count: k.count,
        }),
      MessagesTurnedOff: (k) =>
        Option.some({
          _tag: "MessagesTurnedOff",
          channel: orUnnamed(channelOf(k.socialAccountId)),
        }),
      SocialAccountReconnectRequired: (k) =>
        Option.some({
          _tag: "ChannelReconnectRequired",
          channel: orUnnamed(channelOf(k.socialAccountId)),
        }),
      SocialAccountReconnectSoon: (k) =>
        Option.some({
          _tag: "ChannelReconnectSoon",
          channel: orUnnamed(channelOf(k.socialAccountId)),
          expiresAt: k.expiresAt,
        }),
      SubscriptionStarted: (k) =>
        Option.some({
          _tag: "SubscriptionStarted",
          plan: k.plan,
          interval: k.interval,
          price: k.price,
          startedAt: k.startedAt,
          trialEnd: Option.fromNullOr(k.trialEnd),
          ...(k.reference === undefined ? {} : { reference: k.reference }),
          ...(k.rates === undefined
            ? {}
            : {
                rates: {
                  freeAccounts: k.rates.freeSocialAccounts,
                  bands: k.rates.bands,
                  currency: k.rates.currency,
                },
              }),
        }),
      TrialEnding: (k) =>
        Option.some({
          _tag: "TrialEnding",
          plan: k.plan,
          endsAt: k.endsAt,
          over: k.over.map((excess) => ({
            limit: excess.limit === "socialAccounts" ? ("channels" as const) : excess.limit,
            allowed: excess.allowed,
            used: excess.used,
          })),
        }),
      PaymentMethodNeeded: (k) =>
        Option.some({
          _tag: "PaymentMethodNeeded",
          accounts: k.socialAccounts,
          allowed: k.allowed,
          graceUntil: k.graceUntil,
        }),
      PlansRetiring: (k) => Option.some({ _tag: "PlansRetiring", plan: k.plan, endsAt: k.endsAt }),
      AllowanceReached: (k) =>
        k.meter === "posts"
          ? Option.none()
          : Option.some({
              _tag: "AllowanceReached",
              meter: k.meter,
              allowed: k.allowed,
              resetsAt: k.resetsAt,
            }),
      SpendCapUsed: (k) =>
        k.group === "x"
          ? Option.some({
              _tag: "XSpendCeiling",
              ceiling: k.cap,
              percent: k.percent,
              resetsAt: k.resetsAt,
            })
          : Option.none(),
      SubscriptionRenewing: (k) =>
        Option.some({
          _tag: "SubscriptionRenewing",
          plan: k.plan,
          price: k.price,
          renewsAt: k.renewsAt,
          ...(k.reference === undefined ? {} : { reference: k.reference }),
        }),
      SubscriptionCancelled: (k) =>
        Option.some({ _tag: "SubscriptionCancelled", plan: k.plan, endsAt: k.endsAt }),
      SubscriptionWithdrawn: (k) =>
        Option.some({
          _tag: "SubscriptionWithdrawn",
          plan: k.plan,
          refunded: k.refunded,
          withdrawnAt: k.withdrawnAt,
        }),
      // The endpoint's address may hold a secret: the email names it by its host, else its id.
      WebhookEndpointDisabled: (k) =>
        Option.some({
          _tag: "WebhookEndpointDisabled",
          endpointId: k.endpointId,
          host: k.host ?? k.endpointId,
          reason: k.reason,
        }),
      WebhookDeliveriesFailing: (k) =>
        Option.some({
          _tag: "WebhookDeliveriesFailing",
          endpointId: k.endpointId,
          host: k.host ?? k.endpointId,
        }),
      RecyclingEnded: (k) =>
        Option.some({
          _tag: "RecyclingEnded",
          ruleId: k.ruleId,
          sourcePostId: k.sourcePostId,
          reason: k.reason,
        }),
      FeedStopped: (k) => Option.some({ _tag: "FeedStopped", feedId: k.feedId, reason: k.reason }),
      FollowUpsNotSent: (k) =>
        Option.some({
          _tag: "FollowUpsNotSent",
          ruleId: k.ruleId,
          count: k.count,
          reasons: k.reasons,
        }),
      FollowUpRuleStopped: (k) =>
        Option.some({ _tag: "FollowUpRuleStopped", ruleId: k.ruleId, reason: k.reason }),
      CommentRuleStopped: (k) =>
        Option.some({ _tag: "CommentRuleStopped", ruleId: k.ruleId, reason: k.reason }),
      VideoGenerationEnded: (k) =>
        Option.some({
          _tag: "VideoGenerationEnded",
          generationId: k.generationId,
          mediaId: Option.fromNullOr(k.mediaId),
          outcome: k.outcome,
          reason: videoReason(k.reason),
        }),
      SlideshowEnded: (k) =>
        Option.some({
          _tag: "SlideshowEnded",
          slideshowId: k.slideshowId,
          mediaId: Option.fromNullOr(k.mediaId),
          outcome: k.outcome,
          reason: slideshowReason(k.reason),
        }),
      AdConnectionReconnectRequired: (k) =>
        Option.some({ _tag: "AdConnectionReconnectRequired", network: k.network }),
      AdBoostChanged: (k) =>
        Option.some({
          _tag: "AdBoostChanged",
          boostId: k.boostId,
          postId: k.postId,
          budget: k.budget,
          budgetDigits: k.budgetDigits,
          change: k.change,
          endsAt: k.endsAt,
          reason: Option.fromNullOr(k.reason),
        }),
    }),
  );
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
  return Match.value(kind).pipe(
    Match.withReturnType<string>(),
    Match.tag(
      "PostPublished",
      "PostFailed",
      "PostUnconfirmed",
      "PostApprovalRequested",
      "PostApproved",
      "PostRejected",
      "PostCommented",
      "AdBoostChanged",
      (k) => `${at}/posts/${k.postId}`,
    ),
    Match.tag("CommentsReceived", (k) => `${at}/inbox/${segmentOf(k.threadId)}`),
    Match.tag("MessagesReceived", (k) => `${at}/inbox/messages/${segmentOf(k.conversationId)}`),
    Match.tag("MessagesTurnedOff", () => `${at}/settings/messages`),
    Match.tag(
      "SocialAccountReconnectRequired",
      "SocialAccountReconnectSoon",
      () => `${at}/channels`,
    ),
    Match.tag(
      "SubscriptionStarted",
      "TrialEnding",
      "PaymentMethodNeeded",
      "PlansRetiring",
      "AllowanceReached",
      "SpendCapUsed",
      "SubscriptionRenewing",
      "SubscriptionCancelled",
      "SubscriptionWithdrawn",
      () => `${at}/billing`,
    ),
    Match.tag(
      "WebhookEndpointDisabled",
      "WebhookDeliveriesFailing",
      () => `${at}/settings/webhooks`,
    ),
    Match.tag("RecyclingEnded", (k) => `${at}/settings/recycling?rule=${k.ruleId}`),
    Match.tag("FeedStopped", (k) => `${at}/settings/feeds?feed=${k.feedId}`),
    Match.tag(
      "FollowUpsNotSent",
      "FollowUpRuleStopped",
      (k) => `${at}/settings/follow-ups?rule=${k.ruleId}`,
    ),
    Match.tag("CommentRuleStopped", () => `${at}/settings/comment-rules`),
    Match.tag("VideoGenerationEnded", "SlideshowEnded", () => `${at}/media`),
    Match.tag("AdConnectionReconnectRequired", () => `${at}/ads`),
    Match.exhaustive,
  );
};
