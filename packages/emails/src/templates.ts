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
    }
  | {
      readonly kind: "subscriptionContractConfirmed";
      readonly monthlyPriceUsd: string;
      readonly planTier: string;
      readonly settingsUrl: string;
      readonly startedAtIso: string;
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
  "subscriptionContractConfirmed",
] as const;

const AD_NETWORK_LABELS: Readonly<Record<AdNetwork, string>> = {
  google: "Google Ads",
  meta: "Meta Ads",
  tiktok: "TikTok Ads",
  x: "X Ads",
};

const SOCIAL_PLATFORM_LABELS: Readonly<Record<SocialPlatform, string>> = {
  bluesky: "Bluesky",
  facebook: "Facebook",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  threads: "Threads",
  tiktok: "TikTok",
  x: "X",
  youtube: "YouTube",
};

export type EmailTemplateName = (typeof emailTemplateNames)[number];

export interface EmailOperatorFooter {
  readonly legalLine: string;
  readonly legalNoticeUrl?: string;
  readonly privacyUrl: string;
}

export interface RenderEmailOptions {
  readonly operatorFooter?: EmailOperatorFooter;
}

/**
 * Mandatory French Commercial Code (Art. R123-237 & Art. L224-1) corporate identity
 * and legal links for emails sent by Peal Cloud. Never attach this on self-hosted instances.
 */
export const PEAL_CLOUD_OPERATOR_FOOTER: EmailOperatorFooter = {
  legalLine:
    "Peal, SASU (share capital €1,000) · 15 rue Paul Verlaine, 85710 La Garnache, France · RCS La Roche-sur-Yon, SIREN 133 102 822",
  legalNoticeUrl: "https://peal.social/legal/legal-notice",
  privacyUrl: "https://peal.social/legal/privacy-policy",
};

interface FrameInput {
  readonly accentColor: string;
  readonly badgeText: string;
  readonly bodyParagraphs: readonly string[];
  readonly ctaLabel: string;
  readonly ctaUrl: string;
  readonly heading: string;
  readonly operatorFooter?: EmailOperatorFooter | undefined;
  readonly privacyNotice?: string | undefined;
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

  const privacyNoticeHtml =
    input.privacyNotice === undefined
      ? ""
      : `<p style="margin:18px 0 0;color:#6b7280;font-size:12px;line-height:1.5;">${escapeHtml(input.privacyNotice)}</p>`;

  const operatorFooterHtml =
    input.operatorFooter === undefined
      ? ""
      : [
          `<p style="margin:6px 0 0;color:#6b7280;font-size:11px;line-height:1.5;">${escapeHtml(input.operatorFooter.legalLine)}</p>`,
          `<p style="margin:6px 0 0;color:#6b7280;font-size:11px;line-height:1.5;"><a href="${safeHttpUrl(input.operatorFooter.privacyUrl)}" style="color:#4b5563;text-decoration:underline;">Privacy Policy</a>${
            input.operatorFooter.legalNoticeUrl === undefined
              ? ""
              : ` · <a href="${safeHttpUrl(input.operatorFooter.legalNoticeUrl)}" style="color:#4b5563;text-decoration:underline;">Legal Notice</a>`
          }</p>`,
        ].join("");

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
    privacyNoticeHtml,
    '<p style="margin:20px 0 0;color:#6b7280;font-size:12px;">Peal · Open-source social media &amp; ads control plane</p>',
    operatorFooterHtml,
    "</td></tr></table></body></html>",
  ].join("");

  const operatorFooterText =
    input.operatorFooter === undefined
      ? []
      : [
          input.operatorFooter.legalLine,
          `Privacy Policy: ${safePlainHttpUrl(input.operatorFooter.privacyUrl)}`,
          ...(input.operatorFooter.legalNoticeUrl === undefined
            ? []
            : [
                `Legal Notice: ${safePlainHttpUrl(input.operatorFooter.legalNoticeUrl)}`,
              ]),
        ];

  const text = [
    input.heading,
    "",
    ...input.bodyParagraphs,
    "",
    `${input.ctaLabel}: ${safePlainHref}`,
    ...(input.privacyNotice === undefined ? [] : ["", input.privacyNotice]),
    "",
    "Peal — https://peal.social",
    ...operatorFooterText,
  ].join("\n");

  return { html, subject: safeSubject, text };
};

const formatAccountCount = (count: number): string =>
  `${String(count)} ${count === 1 ? "account" : "accounts"}`;

const formatPostCount = (count: number): string =>
  count === 1 ? "a post" : `${String(count)} posts`;

/** Problems a publishing alert spells out. A post can have a hundred accounts. */
const MAX_LISTED_FAILURES = 10;

/** Drops the error's class name, such as `UnprocessableEntity: `, and keeps what the network said. */
const plainFailureReason = (reason: string): string =>
  reason.replace(/^(?!LinkedIn|TikTok|YouTube)(?:[A-Z][a-z]+){2,}: (?=.)/u, "");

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
      const state = unconfirmed ? "not confirmed" : "not published";

      return `${SOCIAL_PLATFORM_LABELS[platform]}, ${formatAccountCount(group.length)}, ${state}: ${plainFailureReason(failureReason)}`;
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
  email: Extract<PealEmail, { readonly kind: "postPublishFailed" }>,
  options?: RenderEmailOptions
): RenderedEmail => {
  const [first, ...others] = email.failures;
  const platforms = new Set(email.failures.map(({ platform }) => platform));
  const isOnePlatform = first !== undefined && platforms.size === 1;
  const isSingle = first !== undefined && others.length === 0;
  const canRetry = email.failures.some(({ unconfirmed }) => !unconfirmed);
  const hasUnconfirmed = email.failures.some(({ unconfirmed }) => unconfirmed);

  const where = isOnePlatform
    ? SOCIAL_PLATFORM_LABELS[first.platform]
    : formatAccountCount(email.failures.length);

  let heading = `A post didn't go out on ${where}`;

  if (hasUnconfirmed) {
    heading = canRetry
      ? `A post has problems on ${where}`
      : `A post isn't confirmed on ${where}`;
  }

  return renderFrame({
    accentColor: "#ffca00",
    badgeText: "Publishing",
    bodyParagraphs: [
      `"${email.postPreview}" in ${email.workspaceName}`,
      ...(isSingle
        ? [`Reason: ${plainFailureReason(first.failureReason)}`]
        : listPostFailures(email.failures)),
      ...(hasUnconfirmed
        ? [
            "A post that isn't confirmed may be live. Check the network before you post it again, or it may go out twice.",
          ]
        : []),
    ],
    ctaLabel: "Open post",
    ctaUrl: email.postUrl,
    heading,
    operatorFooter: options?.operatorFooter,
    subject: `${heading}: ${email.workspaceName}`,
  });
};

const renderAccountReconnect = (
  email: Extract<PealEmail, { readonly kind: "accountReconnectRequired" }>,
  operatorFooter?: EmailOperatorFooter
): RenderedEmail => {
  const { connectionHandle, platform } = email;

  const label =
    platform === "google" || platform === "meta"
      ? AD_NETWORK_LABELS[platform]
      : SOCIAL_PLATFORM_LABELS[platform];

  return renderFrame({
    accentColor: "#ffca00",
    badgeText: "Connection",
    bodyParagraphs: [
      `Peal can't use ${connectionHandle} on ${label} in ${email.workspaceName} until you reconnect it.`,
      `Reason: ${email.reason}`,
    ],
    ctaLabel: "Reconnect account",
    ctaUrl: email.reconnectUrl,
    heading: `Reconnect ${connectionHandle} on ${label}`,
    operatorFooter,
    subject: `Reconnect ${connectionHandle} on ${label}`,
  });
};

const renderSubscriptionCancellationConfirmed = (
  email: Extract<
    PealEmail,
    { readonly kind: "subscriptionCancellationConfirmed" }
  >,
  operatorFooter?: EmailOperatorFooter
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
    operatorFooter,
    subject: `Cancellation confirmed — ${workspaceName}`,
  });
};

const renderSubscriptionContractConfirmed = (
  email: Extract<PealEmail, { readonly kind: "subscriptionContractConfirmed" }>,
  operatorFooter?: EmailOperatorFooter
): RenderedEmail => {
  const workspaceName =
    plainMailText(email.workspaceName, 80) || "your workspace";

  const planTier = plainMailText(email.planTier, 40);
  const monthlyPriceUsd = plainMailText(email.monthlyPriceUsd, 160);
  const subscriptionId = plainMailText(email.subscriptionId, 120);
  const startedAtIso = plainMailText(email.startedAtIso, 60);

  return renderFrame({
    accentColor: "#415eee",
    badgeText: "Contract Confirmation",
    bodyParagraphs: [
      "Keep this email on a durable medium as confirmation of your Peal Cloud subscription contract (French Consumer Code, Article L221-13).",
      "Operator: Peal, a French simplified joint-stock company with a single shareholder (société par actions simplifiée unipersonnelle, SASU), registered at 15 rue Paul Verlaine, 85710 La Garnache, France — RCS La Roche-sur-Yon, SIREN 133 102 822, SIRET 133 102 822 00011, VAT FR24 133 102 822. Contact: hello@peal.social · +33 7 66 90 46 73.",
      `Subscription summary: Workspace: ${workspaceName} · Plan: ${planTier} · Price: ${monthlyPriceUsd} (excluding applicable tax; Sold through Link, LLC, a Stripe company, acts as merchant of record, collects any applicable sales tax or VAT, and issues your receipt and invoice) · Subscription ID: ${subscriptionId} · Started on: ${startedAtIso} · Term & renewal: open-ended monthly subscription with no fixed term, renewing automatically each month until you cancel.`,
      "Cancellation: You may cancel online at any time with no notice period and no fee in Settings > Billing > Cancel plan (then Confirm cancellation), or by emailing hello@peal.social from the address on your account if you cannot sign in. Your paid plan stays active until the end of the billing period you paid for, then your workspace moves to the Free plan (posts and drafts remain intact; any extra Scale accounts not yet billed for the final period are charged when the plan ends).",
      "14-day right of withdrawal (consumers): If you subscribed as a consumer (not for business purposes), you may withdraw from this contract within 14 calendar days of the day you subscribed without giving a reason (French Consumer Code, Articles L221-18 and L221-21). Using Peal during those 14 days does not waive this right. To withdraw online, open Settings > Billing, select Withdraw from contract here, enter your name and email address, and select Confirm withdrawal. You can also withdraw by emailing hello@peal.social or writing to Peal, 15 rue Paul Verlaine, 85710 La Garnache, France (using the model form below if you wish). Cancel plan is not a withdrawal: it ends future renewals without a refund. Upon withdrawal, we end the paid plan immediately, move your workspace to the Free plan (keeping your posts and drafts), and refund everything you paid within 14 days via your original payment method with no fee.",
      "Model withdrawal form (complete and return this form only if you wish to withdraw from the contract):",
      "To Peal, 15 rue Paul Verlaine, 85710 La Garnache, France, hello@peal.social: I/We (*) hereby give notice that I/We (*) withdraw from my/our (*) contract for the provision of the following service: a Peal Cloud paid plan. Ordered on (*)/received on (*): ____ · Name of consumer(s): ____ · Address of consumer(s): ____ · Signature of consumer(s) (only if this form is notified on paper): ____ · Date: ____ · (*) Delete as appropriate.",
      "Legal guarantee & consumer mediation: If you are a consumer, you benefit from the legal guarantee of conformity for digital services (French Consumer Code, Articles L224-25-12 and following) and any mandatory consumer protection rules of your country of residence. After a prior written complaint to legal@peal.social, a consumer may refer an unresolved dispute free of charge to our consumer mediator: SAS Médiation Solution (membership MS/26/F10D6096), 222 chemin de la Bergerie, 01800 Saint-Jean-de-Niost, France — mediation@sasmediationsolution-conso.fr — https://www.sasmediationsolution-conso.fr.",
      "Legal documents: Terms of Service: https://peal.social/legal/terms-of-service · Privacy Policy: https://peal.social/legal/privacy-policy · Legal Notice: https://peal.social/legal/legal-notice",
    ],
    ctaLabel: "Open billing settings",
    ctaUrl: email.settingsUrl,
    heading: `Your Peal Cloud ${planTier} subscription is confirmed`,
    operatorFooter,
    subject: `Subscription confirmation — ${workspaceName}`,
  });
};

const renderContractWithdrawalAcknowledged = (
  email: Extract<
    PealEmail,
    { readonly kind: "contractWithdrawalAcknowledged" }
  >,
  operatorFooter?: EmailOperatorFooter
): RenderedEmail => {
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
    operatorFooter,
    subject: `Withdrawal confirmation (${email.referenceId}) — ${workspaceName}`,
  });
};

/** Renders Peal transactional emails into escaped HTML + plain text. */
export const renderEmail = (
  email: PealEmail,
  options?: RenderEmailOptions
): RenderedEmail => {
  const operatorFooter = options?.operatorFooter;

  switch (email.kind) {
    case "verifyEmail": {
      return renderFrame({
        accentColor: "#415eee",
        badgeText: "Peal Account",
        bodyParagraphs: [
          `Hi ${plainMailText(email.recipientName, 60) || "there"},`,
          "Confirm your email address, then sign in to Peal.",
        ],
        ctaLabel: "Verify email address",
        ctaUrl: email.verifyUrl,
        heading: "Confirm your email address",
        operatorFooter,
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

      const privacyNotice =
        operatorFooter === undefined
          ? `You received this email because ${inviterName} entered your email address to invite you to ${workspaceName} on this Peal instance. If you do not wish to join, you can ignore this message or contact the workspace administrator.`
          : `You received this email because ${inviterName} entered your email address to invite you to ${workspaceName} on Peal. If you do not wish to join, you can ignore this message. For how your data is handled and your rights, see the Privacy Policy below or write to privacy@peal.social.`;

      return renderFrame({
        accentColor: "#415eee",
        badgeText: "Team Invitation",
        bodyParagraphs: [
          `${inviterName} invited you to join ${workspaceName} on Peal as a workspace ${email.role}.`,
        ],
        ctaLabel: "Accept invitation",
        ctaUrl: email.inviteUrl,
        heading: `Join ${workspaceName} on Peal`,
        operatorFooter,
        privacyNotice,
        subject: `You're invited to ${workspaceName} on Peal`,
      });
    }

    case "accountReconnectRequired": {
      return renderAccountReconnect(email, operatorFooter);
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
        operatorFooter,
        subject: `${accounts} paused in ${workspaceName}`,
      });
    }

    case "postPublishFailed": {
      return renderPostFailure(email, options);
    }

    case "reviewBatchReady": {
      const workspaceName = plainMailText(email.workspaceName, 80);

      const privacyNotice =
        operatorFooter === undefined
          ? `You received this email because a member of ${workspaceName} entered your email address to share posts for review on this Peal instance. No account is required, and if you were not expecting this request you can ignore this message or contact the sender.`
          : `You received this email because a member of ${workspaceName} entered your email address to share posts for review on Peal. No account is required, and if you were not expecting this request you can ignore this message. For how your data is handled and your rights, see the Privacy Policy below or write to privacy@peal.social.`;

      return renderFrame({
        accentColor: "#b9a6ff",
        badgeText: "Review",
        bodyParagraphs: [
          `${workspaceName} shared ${formatPostCount(email.postCount)} for your review: "${plainMailText(email.batchTitle, 80)}".`,
          "You don't need an account. Open the link to approve or comment.",
        ],
        ctaLabel: "Review posts",
        ctaUrl: email.reviewUrl,
        // Fixed, so a sender can't write the first thing the recipient reads.
        heading: "Posts are ready for your review",
        operatorFooter,
        privacyNotice,
        subject: "Posts are ready for your review on Peal",
      });
    }

    case "adChangePendingApproval": {
      const networkLabel = AD_NETWORK_LABELS[email.network];

      return renderFrame({
        accentColor: "#b9a6ff",
        badgeText: networkLabel,
        bodyParagraphs: [
          `A ${networkLabel} change in ${email.workspaceName} needs your approval. Nothing changes until you approve it.`,
          `What it does: ${AD_CHANGE_LABELS[email.changeKind]}${email.writtenValue === null ? "" : ` ("${plainMailText(email.writtenValue, 120)}")`}`,
          `Applies to: ${plainMailText(email.targetRef, 120)}`,
          `Daily budget after approval: ${email.dailyBudget ?? "not changed"}`,
          `Daily budget now: ${email.currentDailyBudget ?? "see the change in Peal"}`,
          `Proposed by: ${email.proposedBy}`,
          `Reason given: ${plainMailText(email.rationale, 500)}`,
        ],
        ctaLabel: "Review change",
        ctaUrl: email.reviewUrl,
        heading: `Approve a ${networkLabel} change`,
        operatorFooter,
        subject: `Approval needed: ${networkLabel} change in ${email.workspaceName}`,
      });
    }

    case "contractWithdrawalAcknowledged": {
      return renderContractWithdrawalAcknowledged(email, operatorFooter);
    }

    case "subscriptionCancellationConfirmed": {
      return renderSubscriptionCancellationConfirmed(email, operatorFooter);
    }

    case "subscriptionContractConfirmed": {
      return renderSubscriptionContractConfirmed(email, operatorFooter);
    }

    default: {
      const unreachable: never = email;

      return unreachable;
    }
  }
};
