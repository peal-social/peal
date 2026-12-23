import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import type { WorkspaceRole } from "@peal/shared/Roles";

import {
  escapeHtml,
  safeHttpUrl,
  safePlainHttpUrl,
  sanitizeEmailHeader,
} from "./escape.ts";

export interface RenderedEmail {
  readonly html: string;
  readonly subject: string;
  readonly text: string;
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
      readonly failureReason: string;
      readonly kind: "postPublishFailed";
      readonly platform: SocialPlatform;
      readonly postPreview: string;
      readonly postUrl: string;
      readonly unconfirmed: boolean;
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
      readonly currentValue: string;
      readonly field: string;
      readonly kind: "adChangePendingApproval";
      readonly network: AdNetwork;
      readonly proposedValue: string;
      readonly rationale: string;
      readonly reviewUrl: string;
      readonly workspaceName: string;
    }
  | {
      readonly consumerEmail: string;
      readonly consumerName: string;
      readonly kind: "contractWithdrawalAcknowledged";
      readonly planTier: string;
      readonly referenceId: string;
      readonly refundedUsd: string;
      readonly settingsUrl: string;
      readonly withdrawnAtIso: string;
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

/** Renders any of the 6 core Peal V2 transactional emails into escaped HTML + plain text. */
export const renderEmail = (email: PealEmail): RenderedEmail => {
  switch (email.kind) {
    case "verifyEmail": {
      return renderFrame({
        accentColor: "#415eee",
        badgeText: "Peal Account",
        bodyParagraphs: [
          `Hi ${email.recipientName},`,
          "Confirm your email address to sign in to Peal and activate your workspace.",
        ],
        ctaLabel: "Verify email address",
        ctaUrl: email.verifyUrl,
        heading: "Confirm your email address",
        subject: "Verify your Peal email address",
      });
    }

    case "workspaceInvitation": {
      return renderFrame({
        accentColor: "#415eee",
        badgeText: "Team Invitation",
        bodyParagraphs: [
          `${email.inviterName} invited you to join ${email.workspaceName} on Peal as a workspace ${email.role}.`,
          "Accept the invitation to review drafts, manage connections, or schedule posts.",
        ],
        ctaLabel: "Accept invitation",
        ctaUrl: email.inviteUrl,
        heading: `Join ${email.workspaceName} on Peal`,
        subject: `You're invited to ${email.workspaceName} on Peal`,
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
      const accounts = `${String(email.pausedCount)} ${email.pausedCount === 1 ? "account" : "accounts"}`;

      return renderFrame({
        accentColor: "#ffca00",
        badgeText: "Accounts paused",
        bodyParagraphs: [
          email.accountLimit === 0
            ? `${email.workspaceName} is on the Free plan, and only one of your Free workspaces can use accounts. We paused ${accounts} here.`
            : `${email.workspaceName} has more accounts than its plan covers, which is ${String(email.accountLimit)}. We kept the ones you chose, or the busiest ones if you didn't choose, and paused ${accounts}.`,
          "Paused accounts stay connected and keep their history and scheduled posts, but nothing is published from them. To bring them all back, move to a plan that covers them. To swap one in, disconnect an account you no longer use, then resume the one you want.",
        ],
        ctaLabel: "See paused accounts",
        ctaUrl: email.connectionsUrl,
        heading: `${accounts} paused in ${email.workspaceName}`,
        subject: `${accounts} paused in ${email.workspaceName}`,
      });
    }

    case "postPublishFailed": {
      const stateLabel = email.unconfirmed
        ? "could not be confirmed live"
        : "failed to publish";

      return renderFrame({
        accentColor: "#ffca00",
        badgeText: "Publishing Alert",
        bodyParagraphs: [
          `A scheduled post on ${email.platform} in ${email.workspaceName} ${stateLabel}. Your draft text and media were preserved untouched.`,
          `Preview: "${email.postPreview}"`,
          `Details: ${email.failureReason}`,
        ],
        ctaLabel: "Open post & retry",
        ctaUrl: email.postUrl,
        heading: `Scheduled ${email.platform} post needs review`,
        subject: `Publishing alert on ${email.platform}: ${email.workspaceName}`,
      });
    }

    case "reviewBatchReady": {
      return renderFrame({
        accentColor: "#b9a6ff",
        badgeText: "Zero-Login Client Review",
        bodyParagraphs: [
          `${email.workspaceName} shared "${email.batchTitle}" (${String(email.postCount)} post(s)) for your review.`,
          "No account or password is required—approve or leave comments directly from your phone or desktop.",
        ],
        ctaLabel: "Review posts now",
        ctaUrl: email.reviewUrl,
        heading: `Ready for review: ${email.batchTitle}`,
        subject: `Review ready: ${email.batchTitle} (${email.workspaceName})`,
      });
    }

    case "adChangePendingApproval": {
      const networkLabel = AD_NETWORK_LABELS[email.network];

      return renderFrame({
        accentColor: "#b9a6ff",
        badgeText: `${networkLabel} · Change Sheet Approval`,
        bodyParagraphs: [
          `A proposed ${networkLabel} change in ${email.workspaceName} is waiting for your approval before any ad spend changes.`,
          `Field: ${email.field} (${email.currentValue} -> ${email.proposedValue})`,
          `Rationale: ${email.rationale}`,
        ],
        ctaLabel: "Inspect Change Sheet",
        ctaUrl: email.reviewUrl,
        heading: `Approve ${networkLabel} Change Sheet proposal`,
        subject: `Approval needed: ${networkLabel} change in ${email.workspaceName}`,
      });
    }

    case "contractWithdrawalAcknowledged": {
      return renderFrame({
        accentColor: "#415eee",
        badgeText: "Withdrawal Acknowledgment",
        bodyParagraphs: [
          `We confirm receipt of your 14-day right-of-withdrawal notice (French Consumer Code, Articles L221-18 and L221-21) submitted online on ${email.withdrawnAtIso}.`,
          `Reference: ${email.referenceId} · Consumer: ${email.consumerName} (${email.consumerEmail}) · Workspace: ${email.workspaceName} · Plan: ${email.planTier}`,
          `Your paid subscription has been ended immediately and your workspace moved to the Free plan (your posts and drafts remain intact). Total refund issued to your original payment method with no fee: ${email.refundedUsd}.`,
          "Keep this email as durable proof of your withdrawal request.",
        ],
        ctaLabel: "Open billing settings",
        ctaUrl: email.settingsUrl,
        heading: "Your withdrawal request is confirmed",
        subject: `Withdrawal confirmation (${email.referenceId}) — ${email.workspaceName}`,
      });
    }

    default: {
      const unreachable: never = email;

      return unreachable;
    }
  }
};
