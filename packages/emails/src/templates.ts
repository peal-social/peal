import type { AdChangeKind, AdNetwork } from "@peal/shared/Ads";
import { AD_CHANGE_LABELS } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import type { WorkspaceRole } from "@peal/shared/Roles";

import {
  escapeHtml,
  plainMailText,
  safeHttpUrl,
  safePlainHttpUrl,
  sanitizeEmailHeader,
} from "./escape.ts";

export interface RenderedEmail {
  readonly html: string;
  readonly subject: string;
  readonly text: string;
}

interface PostFailure {
  readonly failureReason: string;
  readonly platform: SocialPlatform;
  readonly unconfirmed: boolean;
}

export type PealEmail =
  | {
      readonly kind: "verifyEmail";
      readonly recipientName: string;
      readonly verifyUrl: string;
    }
  | {
      readonly inviterName: string;
      readonly inviteUrl: string;
      readonly kind: "workspaceInvitation";
      readonly role: WorkspaceRole;
      readonly workspaceName: string;
    }
  | {
      readonly connectionHandle: string;
      readonly kind: "accountReconnectRequired";
      readonly platform: SocialPlatform | AdNetwork;
      readonly reason: string;
      readonly reconnectUrl: string;
      readonly workspaceName: string;
    }
  | {
      readonly accountLimit: number;
      readonly connectionsUrl: string;
      readonly kind: "accountsPaused";
      readonly pausedCount: number;
      readonly workspaceName: string;
    }
  | {
      /** One entry for each account the post didn't reach. */
      readonly failures: readonly PostFailure[];
      readonly kind: "postPublishFailed";
      readonly postPreview: string;
      readonly postUrl: string;
      readonly workspaceName: string;
    }
  | {
      readonly batchTitle: string;
      readonly kind: "reviewBatchReady";
      readonly postCount: number;
      readonly reviewUrl: string;
      readonly workspaceName: string;
    }
  | {
      readonly changeKind: AdChangeKind;
      /** What the campaign spends per day now, as an amount. `null` while Peal hasn't read it. */
      readonly currentDailyBudget: string | null;
      /** The daily budget the change sets, as an amount. `null` when it sets none. */
      readonly dailyBudget: string | null;
      readonly kind: "adChangePendingApproval";
      readonly network: AdNetwork;
      readonly proposedBy: string;
      readonly rationale: string;
      readonly reviewUrl: string;
      readonly targetRef: string;
      /** The name of a new campaign or the keyword, which run as the proposer wrote them. */
      readonly writtenValue: string | null;
      readonly workspaceName: string;
    }
  | {
      readonly consumerEmail: string;
      readonly consumerName: string;
      readonly kind: "contractWithdrawalAcknowledged";
      readonly planTier: string;
      readonly referenceId: string;
      readonly refundedAmount: string;
      readonly settingsUrl: string;
      readonly subscriptionId: string;
      readonly withdrawnAtIso: string;
      readonly workspaceName: string;
    }
  | {
      readonly effectiveEndAtIso: string | null;
      readonly kind: "subscriptionCancellationConfirmed";
      readonly planTier: string;
      readonly settingsUrl: string;
      readonly subscriptionId: string;
      readonly workspaceName: string;
    };

export const emailTemplateNames = [
  "verifyEmail",
  "workspaceInvitation",
  "accountReconnectRequired",
  "postPublishFailed",
  "reviewBatchReady",
  "adChangePendingApproval",
  "contractWithdrawalAcknowledged",
  "subscriptionCancellationConfirmed",
] as const;

const AD_NETWORK_LABELS: Readonly<Record<AdNetwork, string>> = {
  google: "Google Ads",
  meta: "Meta Ads",
  tiktok: "TikTok Ads",
  x: "X Ads",
};

export type EmailTemplateName = (typeof emailTemplateNames)[number];

interface FrameInput {
  readonly accentColor: string;
  readonly badgeText: string;
  readonly bodyParagraphs: readonly string[];
  readonly ctaLabel: string;
  readonly ctaUrl: string;
  readonly heading: string;
  readonly subject: string;
}

const renderFrame = (input: FrameInput): RenderedEmail => {
  const safeHref = safeHttpUrl(input.ctaUrl);
  const safePlainHref = safePlainHttpUrl(input.ctaUrl);
  const safeSubject = sanitizeEmailHeader(input.subject);
  const safeHeading = escapeHtml(input.heading);
  const safeBadge = escapeHtml(input.badgeText);
  const safeCta = escapeHtml(input.ctaLabel);

  const bodyHtml = input.bodyParagraphs
    .map(
      (paragraph) =>
        `<p style="margin:0 0 14px;color:#374151;font-size:15px;line-height:1.6;">${escapeHtml(paragraph)}</p>`
    )
    .join("");

  const html = [
    "<!doctype html>",
    '<html lang="en"><body style="margin:0;padding:32px 16px;background:#f9fafb;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">',
    `<tr><td style="height:4px;background:${input.accentColor};"></td></tr>`,
    '<tr><td style="padding:28px 32px;">',
    `<div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#eef1fe;color:#2840bd;font-size:12px;font-weight:600;margin-bottom:14px;">${safeBadge}</div>`,
    `<h1 style="margin:0 0 14px;color:#111827;font-size:20px;line-height:1.3;">${safeHeading}</h1>`,
    bodyHtml,
    `<p style="margin:24px 0 8px;"><a href="${safeHref}" style="display:inline-block;padding:11px 18px;border-radius:8px;background:#415eee;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;">${safeCta}</a></p>`,
    '<p style="margin:20px 0 0;color:#6b7280;font-size:12px;">Peal · Open-source social media &amp; ads control plane</p>',
    "</td></tr></table></body></html>",
  ].join("");

  const text = [
    input.heading,
    "",
    ...input.bodyParagraphs,
    "",
    `${input.ctaLabel}: ${safePlainHref}`,
    "",
    "Peal — https://peal.social",
  ].join("\n");

  return { html, subject: safeSubject, text };
};

const formatAccountCount = (count: number): string =>
  `${String(count)} ${count === 1 ? "account" : "accounts"}`;

/** Problems a publishing alert spells out. A post can have a hundred accounts. */
const MAX_LISTED_FAILURES = 10;

/** One line for the accounts of a network that failed the same way. */
const listPostFailures = (
  failures: readonly PostFailure[]
): readonly string[] => {
  const groups = new Map<string, readonly PostFailure[]>();

  for (const failure of failures) {
    const key = JSON.stringify([
      failure.platform,
      failure.unconfirmed,
      failure.failureReason,
    ]);

    groups.set(key, [...(groups.get(key) ?? []), failure]);
  }

  const lines = [...groups.values()].flatMap((group) =>
    group.slice(0, 1).map(({ failureReason, platform, unconfirmed }) => {
      const state = unconfirmed
        ? "could not be confirmed live"
        : "failed to publish";

      return `${platform}, ${formatAccountCount(group.length)}, ${state}: ${failureReason}`;
    })
  );

  const hidden = lines.length - MAX_LISTED_FAILURES;

  return hidden > 0
    ? [
        ...lines.slice(0, MAX_LISTED_FAILURES),
        `And ${String(hidden)} more, listed on the post.`,
      ]
    : lines;
};

const renderPostFailure = (
  email: Extract<PealEmail, { readonly kind: "postPublishFailed" }>
): RenderedEmail => {
  const [first, ...others] = email.failures;
  const platforms = new Set(email.failures.map(({ platform }) => platform));
  const isOnePlatform = first !== undefined && platforms.size === 1;
  const onPlatform = isOnePlatform ? ` on ${first.platform}` : "";
  const isSingle = first !== undefined && others.length === 0;

  const stateLabel =
    isSingle && first.unconfirmed
      ? "could not be confirmed live"
      : "failed to publish";

  return renderFrame({
    accentColor: "#ffca00",
    badgeText: "Publishing Alert",
    bodyParagraphs: [
      isSingle
        ? `A scheduled post${onPlatform} in ${email.workspaceName} ${stateLabel}. Your draft text and media were preserved untouched.`
        : `A scheduled post${onPlatform} in ${email.workspaceName} failed to publish or could not be confirmed live on ${formatAccountCount(email.failures.length)}. Your draft text and media were preserved untouched.`,
      `Preview: "${email.postPreview}"`,
      ...(isSingle
        ? [`Details: ${first.failureReason}`]
        : listPostFailures(email.failures)),
    ],
    ctaLabel: "Open post & retry",
    ctaUrl: email.postUrl,
    heading: isOnePlatform
      ? `Scheduled ${first.platform} post needs review`
      : "Scheduled post needs review",
    subject: `Publishing alert${onPlatform}: ${email.workspaceName}`,
  });
};

const renderSubscriptionCancellationConfirmed = (
  email: Extract<
    PealEmail,
    { readonly kind: "subscriptionCancellationConfirmed" }
  >
): RenderedEmail => {
  const workspaceName =
    plainMailText(email.workspaceName, 80) || email.workspaceName;

  const planLabel =
    email.planTier.length > 0
      ? `${email.planTier.charAt(0).toUpperCase()}${email.planTier.slice(1)}`
      : "paid";

  return renderFrame({
    accentColor: "#415eee",
    badgeText: "Cancellation Confirmed",
    bodyParagraphs: [
      `We confirm your request to cancel the Peal Cloud ${planLabel} subscription (${email.subscriptionId}) for ${workspaceName}.`,
      email.effectiveEndAtIso === null
        ? "Your paid plan remains active until the end of your current billing period, after which it will not renew. Any extra Scale accounts not yet billed for the final period are charged when the plan ends."
        : `Your paid plan remains active until the end of your current billing period on ${email.effectiveEndAtIso}, after which it will not renew. Any extra Scale accounts not yet billed for the final period are charged when the plan ends.`,
      `When the billing period ends, ${workspaceName} moves to the Free plan. Your posts, drafts, and analytics exports stay accessible, and any connected social accounts above the Free plan limit are paused (connected with their history kept, without publishing).`,
      "Keep this email as durable confirmation of your cancellation.",
    ],
    ctaLabel: "Open billing settings",
    ctaUrl: email.settingsUrl,
    heading: `Your ${planLabel} plan cancellation is confirmed`,
    subject: `Cancellation confirmed — ${workspaceName}`,
  });
};

/** Renders any of the core Peal V2 transactional emails into escaped HTML + plain text. */
export const renderEmail = (email: PealEmail): RenderedEmail => {
  switch (email.kind) {
    case "verifyEmail": {
      return renderFrame({
        accentColor: "#415eee",
        badgeText: "Peal Account",
        bodyParagraphs: [
          `Hi ${plainMailText(email.recipientName, 60) || "there"},`,
          "Confirm your email address to sign in to Peal and activate your workspace.",
        ],
        ctaLabel: "Verify email address",
        ctaUrl: email.verifyUrl,
        heading: "Confirm your email address",
        subject: "Verify your Peal email address",
      });
    }

    case "workspaceInvitation": {
      const workspaceName = plainMailText(email.workspaceName, 80);

      // The inviter's own address says who is asking; any other text is cleaned like the rest.
      const inviterName = /^[^\s@]{1,64}@[^\s@]{1,189}$/u.test(
        email.inviterName
      )
        ? email.inviterName
        : plainMailText(email.inviterName, 80);

      return renderFrame({
        accentColor: "#415eee",
        badgeText: "Team Invitation",
        bodyParagraphs: [
          `${inviterName} invited you to join ${workspaceName} on Peal as a workspace ${email.role}.`,
          "Accept the invitation to review drafts, manage connections, or schedule posts.",
        ],
        ctaLabel: "Accept invitation",
        ctaUrl: email.inviteUrl,
        heading: `Join ${workspaceName} on Peal`,
        subject: `You're invited to ${workspaceName} on Peal`,
      });
    }

    case "accountReconnectRequired": {
      return renderFrame({
        accentColor: "#ffca00",
        badgeText: "Action Required · Connection",
        bodyParagraphs: [
          `Your ${email.platform} connection (${email.connectionHandle}) in ${email.workspaceName} needs attention before scheduled posts can publish.`,
          `Reason: ${email.reason}`,
        ],
        ctaLabel: "Reconnect account",
        ctaUrl: email.reconnectUrl,
        heading: `Reconnect ${email.connectionHandle} on ${email.platform}`,
        subject: `Action required: reconnect ${email.connectionHandle} (${email.platform})`,
      });
    }

    case "accountsPaused": {
      const accounts = formatAccountCount(email.pausedCount);
      const workspaceName = plainMailText(email.workspaceName, 80);

      return renderFrame({
        accentColor: "#ffca00",
        badgeText: "Accounts paused",
        bodyParagraphs: [
          email.accountLimit === 0
            ? `${workspaceName} is on the Free plan, and only one of your Free workspaces can use accounts. We paused ${accounts} here.`
            : `${workspaceName} has more accounts than its plan covers, which is ${String(email.accountLimit)}. We kept the ones you chose, or the busiest ones if you didn't choose, and paused ${accounts}.`,
          "Paused accounts stay connected and keep their history and scheduled posts, but nothing is published from them. To bring them all back, move to a plan that covers them. To swap one in, disconnect an account you no longer use, then resume the one you want.",
        ],
        ctaLabel: "See paused accounts",
        ctaUrl: email.connectionsUrl,
        heading: `${accounts} paused in ${workspaceName}`,
        subject: `${accounts} paused in ${workspaceName}`,
      });
    }

    case "postPublishFailed": {
      return renderPostFailure(email);
    }

    case "reviewBatchReady": {
      return renderFrame({
        accentColor: "#b9a6ff",
        badgeText: "Zero-Login Client Review",
        bodyParagraphs: [
          `${plainMailText(email.workspaceName, 80)} shared ${String(email.postCount)} post(s) for your review: "${plainMailText(email.batchTitle, 80)}".`,
          "No account or password is required—approve or leave comments directly from your phone or desktop.",
        ],
        ctaLabel: "Review posts now",
        ctaUrl: email.reviewUrl,
        // Fixed, so a sender can't write the first thing the recipient reads.
        heading: "Posts are ready for your review",
        subject: "Posts are ready for your review on Peal",
      });
    }

    case "adChangePendingApproval": {
      const networkLabel = AD_NETWORK_LABELS[email.network];

      return renderFrame({
        accentColor: "#b9a6ff",
        badgeText: `${networkLabel} · Change Sheet Approval`,
        bodyParagraphs: [
          `A proposed ${networkLabel} change in ${email.workspaceName} is waiting for your approval before any ad spend changes.`,
          `What it does: ${AD_CHANGE_LABELS[email.changeKind]}${email.writtenValue === null ? "" : ` ("${plainMailText(email.writtenValue, 120)}")`}`,
          `Applies to: ${plainMailText(email.targetRef, 120)}`,
          `Daily budget after approval: ${email.dailyBudget ?? "not changed"}`,
          `Daily budget now: ${email.currentDailyBudget ?? "see the Change Sheet"}`,
          `Proposed by: ${email.proposedBy}`,
          `Reason given: ${plainMailText(email.rationale, 500)}`,
        ],
        ctaLabel: "Inspect Change Sheet",
        ctaUrl: email.reviewUrl,
        heading: `Approve ${networkLabel} Change Sheet proposal`,
        subject: `Approval needed: ${networkLabel} change in ${email.workspaceName}`,
      });
    }

    case "contractWithdrawalAcknowledged": {
      const workspaceName =
        plainMailText(email.workspaceName, 80) || email.workspaceName;

      return renderFrame({
        accentColor: "#415eee",
        badgeText: "Withdrawal Acknowledgment",
        bodyParagraphs: [
          `We confirm receipt of your 14-day right-of-withdrawal notice (French Consumer Code, Articles L221-18 and L221-21) submitted online on ${email.withdrawnAtIso}.`,
          `Reference: ${email.referenceId} · Subscription: ${email.subscriptionId} · Consumer: ${plainMailText(email.consumerName, 200)} (${email.consumerEmail}) · Workspace: ${workspaceName} · Plan: ${email.planTier}`,
          `Your paid subscription has been ended immediately and your workspace moved to the Free plan (your posts and drafts remain intact). Total refund issued to your original payment method with no fee: ${email.refundedAmount}.`,
          "Keep this email as durable proof of your withdrawal request.",
        ],
        ctaLabel: "Open billing settings",
        ctaUrl: email.settingsUrl,
        heading: "Your withdrawal request is confirmed",
        subject: `Withdrawal confirmation (${email.referenceId}) — ${workspaceName}`,
      });
    }

    case "subscriptionCancellationConfirmed": {
      return renderSubscriptionCancellationConfirmed(email);
    }

    default: {
      const unreachable: never = email;

      return unreachable;
    }
  }
};
