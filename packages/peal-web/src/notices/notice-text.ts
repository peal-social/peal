import { DateTime, Duration, Match } from "effect";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { Kind } from "peal-domain-notifications/Notice/Kind";
import { disableAfterFailingFor } from "peal-domain-webhooks/Limits";

import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { threadSegmentOf } from "#inbox/inbox-query.ts";
import type { NoticeNames } from "#notices/atoms.ts";

// What a notice says, and where the reader acts on it, written in the
// reader's language from what the notifications model keeps: ids, counts,
// amounts, instants and reasons. The names come from the reader's own
// lists when the page reads them (`NoticeNames`): their workspaces, and
// the social accounts of each.

// A failed post's notice, by what did not go out: the post, or only what
// followed it there.
const failedKeys = {
  firstComment: "event.FirstCommentFailed",
  laterParts: "event.LaterPartsFailed",
  none: "event.PostFailed",
} as const;

// The days an endpoint may fail before Peal turns it off, as the model says.
const webhookFailingDays = Math.round(
  Duration.toHours(disableAfterFailingFor) / 24
);

// The model's words for a reason, where the catalogue kept an older one.
const reasonWords = new Map([
  ["noSocialAccounts", "noChannels"],
  ["perSocialAccountPricingRequired", "perAccountPricingRequired"],
  ["socialAccountDisabled", "channelDisabled"],
  ["socialAccountDisconnected", "channelDisconnected"],
  ["socialAccountGone", "channelGone"],
]);

const wordOf = (reason: string): string => reasonWords.get(reason) ?? reason;

type Failure = NonNullable<
  Extract<Kind, { readonly _tag: "VideoGenerationEnded" }>["reason"]
>;

// A generation's failure, as each catalogue names it: the source it
// lacked is the video's first image, or the slides' media.
const generationReasons = {
  addressRefused: "addressRefused",
  interrupted: "interrupted",
  keyUnreadable: "keyUnreadable",
  notStored: "notStored",
  redirected: "redirected",
  refused: "refused",
  settingsRefused: "settingsRefused",
  storageFull: "storageFull",
  timedOut: "timedOut",
  unavailable: "unavailable",
  unreachable: "unreachable",
  unusableAnswer: "unusableAnswer",
} as const;

const videoReasons = {
  ...generationReasons,
  sourceUnavailable: "imageUnavailable",
} as const satisfies Record<Failure, string>;

const slideshowReasons = {
  ...generationReasons,
  sourceUnavailable: "mediaUnavailable",
} as const satisfies Record<Failure, string>;

const gigabyte = 1_000_000_000;

export interface NoticeText {
  /** The page the notice links to, under the locale's prefix. */
  readonly href: string;
  /** What the link says. */
  readonly open: string;
  readonly text: string;
}

/**
 * Writes notices in the reader's language. A workspace the reader's list
 * no longer holds is one they left; a social account the workspace's list
 * no longer holds, or none, is a disconnected one.
 */
export const useNoticeText = (names: NoticeNames) => {
  const t = useTranslations("Notices");
  const videos = useTranslations("Assistant.videos");
  const slideshows = useTranslations("Assistant.slideshows");
  const workspaceHref = useWorkspaceHref();
  const format = useFormatter();
  const locale = useLocale();

  const channelName = (socialAccountId: string | null) => {
    const account =
      socialAccountId === null
        ? undefined
        : names.accounts.get(socialAccountId);

    return account === undefined
      ? t("unknownChannel")
      : t("channel", {
          handle: account.handle,
          platform: t("platform", { platform: account.platform }),
        });
  };

  const money = (amount: number, currency: string, digits = 2) =>
    format.number(amount / 10 ** digits, {
      currency: currency.toUpperCase(),
      maximumFractionDigits: digits,
      minimumFractionDigits: digits,
      style: "currency",
    });

  const size = (bytes: number) =>
    bytes >= gigabyte
      ? format.number(bytes / gigabyte, {
          maximumFractionDigits: 1,
          style: "unit",
          unit: "gigabyte",
        })
      : format.number(bytes / 1_000_000, {
          maximumFractionDigits: 0,
          style: "unit",
          unit: "megabyte",
        });

  // A calendar day the model counts in UTC, as the server's emails write it.
  const utcDay = (instant: DateTime.Utc) =>
    DateTime.format(instant, { dateStyle: "long", locale, timeZone: "UTC" });

  return (kind: Kind, workspaceId: string): NoticeText => {
    const workspace =
      names.workspaces.get(workspaceId) ?? t("unknownWorkspace");

    const page = (rest: string, name: string, text: string): NoticeText => ({
      href: workspaceHref(workspaceId, rest),
      open: t("open", { page: name }),
      text,
    });

    const post = (postId: string, text: string) =>
      page(`/posts/${postId}`, "post", text);

    const channels = (text: string) => page("/channels", "channels", text);

    const billing = (text: string) => page("/billing", "billing", text);

    const webhooks = (text: string) =>
      page("/settings/webhooks", "webhooks", text);

    const plan = (name: string) => t("plan", { plan: name });

    return Match.valueTags(kind, {
      AdBoostChanged: ({
        budget,
        budgetDigits,
        change,
        endsAt,
        postId,
        reason,
      }) =>
        post(
          postId,
          t("event.AdBoostChanged", {
            budget: money(budget.amount, budget.currency, budgetDigits),
            change,
            endsAt: DateTime.toDate(endsAt),
            reason: t("boostReason", { reason: reason ?? "refused" }),
            workspace,
          })
        ),
      AdConnectionReconnectRequired: ({ network }) =>
        page(
          "/ads",
          "ads",
          t("event.AdConnectionReconnectRequired", {
            network: t("adNetwork", { network }),
            workspace,
          })
        ),
      AllowanceReached: ({ allowed, meter, resetsAt }) =>
        billing(
          t("event.AllowanceReached", {
            allowed,
            meter,
            // The first of next month, in UTC.
            resetsAt: utcDay(resetsAt),
            workspace,
          })
        ),
      CommentRuleStopped: ({ reason }) =>
        page(
          "/settings/comment-rules",
          "commentRules",
          t("event.CommentRuleStopped", { reason: wordOf(reason), workspace })
        ),
      CommentsReceived: ({ count, threadId }) =>
        page(
          `/inbox/${threadSegmentOf(threadId)}`,
          "inbox",
          t("event.CommentsReceived", { count, workspace })
        ),
      FeedStopped: ({ feedId, reason }) =>
        page(
          `/settings/feeds?feed=${feedId}`,
          "feeds",
          t("event.FeedStopped", { reason, workspace })
        ),
      FollowUpRuleStopped: ({ reason, ruleId }) =>
        page(
          `/settings/follow-ups?rule=${ruleId}`,
          "followUps",
          t("event.FollowUpRuleStopped", { reason: wordOf(reason), workspace })
        ),
      FollowUpsNotSent: ({ count, reasons, ruleId }) =>
        page(
          `/settings/follow-ups?rule=${ruleId}`,
          "followUps",
          t("event.FollowUpsNotSent", {
            count,
            reasons: reasons
              .map((reason) => t("followUpReason", { count, reason }))
              .join(t("reasonsJoint")),
            workspace,
          })
        ),
      MessagesReceived: ({ conversationId, count, socialAccountId }) =>
        page(
          `/inbox/messages/${conversationId}`,
          "inbox",
          t("event.MessagesReceived", {
            channel: channelName(socialAccountId),
            count,
            workspace,
          })
        ),
      MessagesTurnedOff: ({ socialAccountId }) =>
        page(
          "/inbox",
          "inbox",
          t("event.MessagesTurnedOff", {
            channel: channelName(socialAccountId),
            workspace,
          })
        ),
      PaymentMethodNeeded: ({ allowed, graceUntil, socialAccounts }) =>
        billing(
          t("event.PaymentMethodNeeded", {
            accounts: socialAccounts,
            allowed,
            // The exact instant, in UTC: a day alone reads as included,
            // and shifts west of UTC.
            graceUntil: DateTime.format(graceUntil, {
              dateStyle: "long",
              locale,
              timeStyle: "short",
              timeZone: "UTC",
            }),
            workspace,
          })
        ),
      PlansRetiring: ({ endsAt, plan: name }) =>
        billing(
          t("event.PlansRetiring", {
            endsAt: DateTime.toDate(endsAt),
            plan: plan(name),
            workspace,
          })
        ),
      PostApprovalRequested: ({ postId, scheduledAt }) =>
        post(
          postId,
          t("event.PostApprovalRequested", {
            scheduledAt: DateTime.toDate(scheduledAt),
            workspace,
          })
        ),
      PostApproved: ({ by, late, postId }) =>
        post(
          postId,
          t(late ? "event.PostApprovedLate" : "event.PostApproved", {
            by,
            workspace,
          })
        ),
      PostCommented: ({ by, postId }) =>
        post(postId, t("event.PostCommented", { by, workspace })),
      PostFailed: ({ notSent, postId, reason, socialAccountId }) =>
        post(
          postId,
          t(failedKeys[notSent ?? "none"], {
            channel: channelName(socialAccountId),
            reason: t("reason", { reason: wordOf(reason) }),
            workspace,
          })
        ),
      PostPublished: ({ postId, socialAccountId }) =>
        post(
          postId,
          t("event.PostPublished", {
            channel: channelName(socialAccountId),
            workspace,
          })
        ),
      PostRejected: ({ by, postId }) =>
        post(postId, t("event.PostChangesRequested", { by, workspace })),
      PostUnconfirmed: ({ postId, socialAccountId }) =>
        post(
          postId,
          t("event.PostUnconfirmed", {
            channel: channelName(socialAccountId),
            workspace,
          })
        ),
      RecyclingEnded: ({ reason, ruleId }) =>
        page(
          `/settings/recycling?rule=${ruleId}`,
          "recycling",
          t("event.RecyclingEnded", { reason: wordOf(reason), workspace })
        ),
      SlideshowEnded: ({ outcome, reason }) =>
        page(
          "/media",
          "media",
          t("event.SlideshowEnded", {
            outcome,
            reason: slideshows(
              `reasons.${slideshowReasons[reason ?? "refused"]}`
            ),
            workspace,
          })
        ),
      SocialAccountReconnectRequired: ({ socialAccountId }) =>
        channels(
          t("event.ChannelReconnectRequired", {
            channel: channelName(socialAccountId),
            workspace,
          })
        ),
      SocialAccountReconnectSoon: ({ expiresAt, socialAccountId }) =>
        channels(
          t("event.ChannelReconnectSoon", {
            channel: channelName(socialAccountId),
            expiresAt: DateTime.toDate(expiresAt),
            workspace,
          })
        ),
      SpendCapUsed: ({ cap, group, percent, resetsAt }) =>
        billing(
          t(
            group === "x"
              ? "event.XSpendCeiling"
              : "event.AssistantSpendCeiling",
            {
              ceiling: money(cap, "usd"),
              percent,
              // The first of next month, in UTC.
              resetsAt: utcDay(resetsAt),
              workspace,
            }
          )
        ),
      SubscriptionCancelled: ({ endsAt, plan: name }) =>
        billing(
          t("event.SubscriptionCancelled", {
            endsAt: DateTime.toDate(endsAt),
            plan: plan(name),
            workspace,
          })
        ),
      SubscriptionRenewing: ({ plan: name, price, renewsAt }) =>
        billing(
          t("event.SubscriptionRenewing", {
            plan: plan(name),
            price: money(price.amount, price.currency),
            renewsAt: DateTime.toDate(renewsAt),
            workspace,
          })
        ),
      SubscriptionStarted: ({
        interval,
        plan: name,
        price,
        startedAt,
        trialEnd,
      }) =>
        billing(
          trialEnd === null
            ? t("event.SubscriptionStarted", {
                interval,
                plan: plan(name),
                price: money(price.amount, price.currency),
                startedAt: DateTime.toDate(startedAt),
                workspace,
              })
            : t("event.TrialStarted", {
                endsAt: DateTime.toDate(trialEnd),
                plan: plan(name),
                workspace,
              })
        ),
      SubscriptionWithdrawn: ({ plan: name, refunded, withdrawnAt }) =>
        billing(
          t("event.SubscriptionWithdrawn", {
            plan: plan(name),
            refunded: money(refunded.amount, refunded.currency),
            withdrawnAt: DateTime.toDate(withdrawnAt),
            workspace,
          })
        ),
      TrialEnding: ({ endsAt, over, plan: name }) =>
        billing(
          over.length === 0
            ? t("event.TrialEnding", {
                endsAt: DateTime.toDate(endsAt),
                plan: plan(name),
                workspace,
              })
            : t("event.TrialEndingOver", {
                endsAt: DateTime.toDate(endsAt),
                over: over
                  .map(({ allowed, limit, used }) =>
                    limit === "mediaStorage"
                      ? t("excessStorage", {
                          allowed: size(allowed),
                          used: size(used),
                        })
                      : t("excess", {
                          allowed,
                          limit:
                            limit === "socialAccounts" ? "channels" : limit,
                          used,
                        })
                  )
                  .join(", "),
                plan: plan(name),
                workspace,
              })
        ),
      // Only the member who asked for the video hears of it.
      VideoGenerationEnded: ({ outcome, reason }) =>
        page(
          "/media",
          "media",
          t("event.VideoGenerationEnded", {
            outcome,
            reason: videos(`reasons.${videoReasons[reason ?? "refused"]}`),
            workspace,
          })
        ),
      // The endpoint by its host, else its id: its address may hold a
      // secret, so the notice carries none of it.
      WebhookDeliveriesFailing: ({ endpointId, host }) =>
        webhooks(
          t("event.WebhookDeliveriesFailing", {
            days: webhookFailingDays,
            host: host ?? endpointId,
            workspace,
          })
        ),
      WebhookEndpointDisabled: ({ endpointId, host, reason }) =>
        webhooks(
          t("event.WebhookEndpointDisabled", {
            days: webhookFailingDays,
            host: host ?? endpointId,
            reason,
            workspace,
          })
        ),
    });
  };
};
