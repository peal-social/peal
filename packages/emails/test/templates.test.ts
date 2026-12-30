import { describe, expect, it } from "bun:test";

import type { RenderEmailOptions } from "../src/layout.ts";
import { PEAL_CLOUD_OPERATOR_FOOTER } from "../src/layout.ts";
import type { PealEmail } from "../src/templates.ts";
import { renderEmail as renderWith } from "../src/templates.ts";
import { appUrl, emailFixtures } from "./fixtures.ts";

const renderEmail = (
  email: PealEmail,
  options?: Omit<RenderEmailOptions, "appUrl">
) => renderWith(email, { appUrl, ...options });

const alertFor = (
  failures: Extract<
    PealEmail,
    { readonly kind: "postPublishFailed" }
  >["failures"]
) =>
  renderEmail({
    failures,
    kind: "postPublishFailed",
    postPreview: "New roast, out today",
    postUrl: "https://app.peal.social/ws_1/publish/post_1",
    workspaceName: "Northwind Agency",
  });

/** What a reader sees, without the markup. */
const wordsOf = (html: string) =>
  html
    .replace(/<style>.*?<\/style>/u, "")
    .replaceAll(/<[^>]+>/gu, " ")
    .replaceAll("&gt;", ">")
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll(/\s+/gu, " ");

describe("Peal transactional emails", () => {
  it("escapes hostile HTML payloads and rejects non-HTTP CTA links", () => {
    const hostileScheme = ["java", "script:"].join("");

    const rendered = renderEmail({
      changeKind: "createPausedCampaign",
      currentDailyBudget: null,
      dailyBudget: "75.00 USD",
      kind: "adChangePendingApproval",
      network: "meta",
      proposedBy: '<img src="x"> bot',
      rationale: '<script>alert("xss")</script> ROAS > 3x',
      reviewUrl: `${hostileScheme}alert(1)`,
      targetRef: "<b>camp_1</b>",
      workspaceName: "Peal <Studio>",
      writtenValue: "<i>$5/day</i>",
    });

    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).not.toContain(hostileScheme);
    expect(rendered.text).not.toContain(hostileScheme);
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.html).toContain("https://app.peal.social");
    expect(rendered.text).toContain("https://app.peal.social");
    expect(rendered.html).not.toMatch(/<(?:img src="x"|b>|i>)/u);

    const injectedHeader = renderEmail({
      batchTitle: "Q1\r\nBcc: attacker@evil.example",
      kind: "reviewBatchReady",
      postCount: 2,
      reviewUrl: "https://app.peal.social/review/tok_1",
      workspaceName: "Northwind\nAgency",
    });

    expect(injectedHeader.subject).not.toContain("\r");
    expect(injectedHeader.subject).not.toContain("\n");
  });

  it("renders review batch and reconnect alert templates with clear subject and CTA", () => {
    const review = renderEmail({
      batchTitle: "Week of Dec 16",
      kind: "reviewBatchReady",
      postCount: 5,
      reviewUrl: "https://app.peal.social/review/tok_synthetic",
      workspaceName: "Northwind Agency",
    });

    expect(review.subject).toBe("Posts are ready for your review on Peal");
    expect(review.text).toContain("Week of Dec 16");
    expect(review.html).toContain(
      "https://app.peal.social/review/tok_synthetic"
    );
    expect(review.text).toContain("5 posts");

    const alert = renderEmail({
      connectionHandle: "@pealsocial",
      kind: "accountReconnectRequired",
      platform: "linkedin",
      reason: "OAuth token expires within 48 hours.",
      reconnectUrl: "https://app.peal.social/settings/connections",
      workspaceName: "Northwind Agency",
    });

    expect(alert.subject).toContain("@pealsocial");
    expect(alert.text).toContain("48 hours");
  });

  it("says once, per network and reason, why a post failed", () => {
    const missing = {
      failureReason: "Connection credentials missing",
      platform: "bluesky" as const,
      unconfirmed: false,
    };

    const unconfirmed = {
      failureReason: "The connection dropped",
      platform: "x" as const,
      unconfirmed: true,
    };

    const one = alertFor([unconfirmed]);
    expect(one.subject).toBe("A post isn't confirmed on X: Northwind Agency");
    expect(one.text).toContain("may go out twice");
    expect(one.text).toContain("Reason: The connection dropped");

    const several = alertFor([missing, unconfirmed, missing]);
    expect(several.subject).toBe(
      "A post has problems on 3 accounts: Northwind Agency"
    );
    expect(several.text).toContain("may go out twice");
    expect(several.text).toContain(
      "Bluesky, 2 accounts, not published: Connection credentials missing"
    );
    expect(several.text).toContain(
      "X, 1 account, not confirmed: The connection dropped"
    );

    expect(alertFor([missing]).subject).toBe(
      "A post didn't go out on Bluesky: Northwind Agency"
    );

    const reasonOf = (failureReason: string) =>
      alertFor([{ ...missing, failureReason }]).text;

    expect(reasonOf("UnprocessableEntity: Text is too long")).toContain(
      "Reason: Text is too long"
    );
    expect(reasonOf("LinkedIn: Text is too long")).toContain(
      "Reason: LinkedIn: Text is too long"
    );

    const many = alertFor(
      Array.from({ length: 12 }, (_, index) => ({
        ...missing,
        failureReason: `Refused with code ${String(index)}`,
      }))
    );

    expect(many.text.match(/Refused with code/gu)).toHaveLength(10);
    expect(many.text).toContain("And 2 more, listed on the post.");
  });

  it("renders exact network labels for all four paid ad networks in approval emails", () => {
    const cases = [
      { expectedLabel: "Meta Ads", network: "meta" as const },
      { expectedLabel: "Google Ads", network: "google" as const },
      { expectedLabel: "TikTok Ads", network: "tiktok" as const },
      { expectedLabel: "X Ads", network: "x" as const },
    ];

    for (const testCase of cases) {
      const rendered = renderEmail({
        changeKind: "updateBudget",
        currentDailyBudget: "50.00 USD",
        dailyBudget: "75.00 USD",
        kind: "adChangePendingApproval",
        network: testCase.network,
        proposedBy: "An agent or app using API key key_1",
        rationale: "Scale top-performing campaign",
        reviewUrl: "https://app.peal.social/ws_1/ads/approvals",
        targetRef: "camp_1",
        workspaceName: "Northwind Agency",
        writtenValue: null,
      });

      expect(rendered.subject).toContain(testCase.expectedLabel);
      expect(rendered.text).toContain(testCase.expectedLabel);
      expect(rendered.html).toContain(testCase.expectedLabel);

      // Everything an owner needs to decide: what, on which campaign, how much, and who asked.
      for (const fact of [
        "Change a daily budget",
        "camp_1",
        "Daily budget after approval: 75.00 USD",
        "Daily budget now: 50.00 USD",
        "Proposed by: An agent or app using API key key_1",
      ]) {
        expect(rendered.text).toContain(fact);
      }

      if (testCase.network !== "google") {
        expect(rendered.subject).not.toContain("Google Ads");
        expect(rendered.text).not.toContain("Google Ads");
        expect(rendered.html).not.toContain("Google Ads");
      }
    }
  });

  it("renders timestamped durable acknowledgment email for 14-day contract withdrawal", () => {
    const rendered = renderEmail({
      consumerEmail: "claire@example.com",
      consumerName: "Claire Martin",
      kind: "contractWithdrawalAcknowledged",
      planTier: "pro",
      referenceId: "wdr_20261223_abc123",
      refundedAmount: "EUR 34.80",
      settingsUrl: "https://app.peal.social/ws_1/settings/billing",
      subscriptionId: "sub_20261223_abc",
      withdrawnAtIso: "2026-12-23T12:00:00.000Z",
      workspaceName: "Northwind Studio",
    });

    expect(rendered.subject).toContain("wdr_20261223_abc123");
    expect(rendered.subject).toContain("Northwind Studio");
    expect(rendered.text).toContain("December 23, 2026, 12:00 UTC");
    expect(rendered.text).toContain("Claire Martin");
    expect(rendered.text).toContain("sub_20261223_abc");
    expect(rendered.text).toContain("EUR 34.80");
    expect(rendered.html).toContain("Articles L221-18 and L221-21");
  });

  it("renders durable cancellation confirmation email with plan tier, end date, and effects", () => {
    const withDate = renderEmail({
      effectiveEndAtIso: "2027-01-23T12:00:00.000Z",
      kind: "subscriptionCancellationConfirmed",
      planTier: "agency",
      settingsUrl: "https://app.peal.social/ws_1/settings/billing",
      subscriptionId: "sub_cancel_1",
      workspaceName: "Northwind Studio",
    });

    expect(withDate.subject).toBe("Cancellation confirmed: Northwind Studio");
    expect(withDate.text).toContain("Agency");
    expect(withDate.text).toContain("sub_cancel_1");
    expect(withDate.text).toContain("January 23, 2027, 12:00 UTC");
    expect(withDate.text).toContain("moves to the Free plan");
    expect(withDate.text).toContain("will not renew");
    expect(withDate.text).toContain("extra Scale accounts");
    expect(withDate.html).toContain(
      "https://app.peal.social/ws_1/settings/billing"
    );

    const withoutDate = renderEmail({
      effectiveEndAtIso: null,
      kind: "subscriptionCancellationConfirmed",
      planTier: "pro",
      settingsUrl: "https://app.peal.social/ws_1/settings/billing",
      subscriptionId: "sub_cancel_2",
      workspaceName: "Northwind Studio",
    });

    expect(withoutDate.text).toContain("Pro");
    expect(withoutDate.text).toContain("end of your current billing period");
    expect(withoutDate.text).not.toContain("null");
  });

  it("renders mandatory Art. L221-5 / L221-13 post-purchase contract confirmation with model withdrawal form", () => {
    const rendered = renderEmail({
      kind: "subscriptionContractConfirmed",
      monthlyPriceUsd: "$29.00 USD/month",
      planTier: "Pro",
      settingsUrl: "https://app.peal.social/ws_1/settings/billing",
      startedAtIso: "2026-12-25T10:30:00.000Z",
      subscriptionId: "sub_synthetic_123",
      workspaceName: "Northstar Coffee",
    });

    expect(rendered.subject).toBe(
      "Subscription confirmation: Northstar Coffee"
    );

    for (const required of [
      "Article L221-13",
      "15 rue Paul Verlaine, 85710 La Garnache, France",
      "RCS La Roche-sur-Yon",
      "SIREN 133 102 822",
      "SIRET 133 102 822 00011",
      "FR24 133 102 822",
      "hello@peal.social",
      "+33 7 66 90 46 73",
      "Northstar Coffee",
      "Pro",
      "$29.00 USD/month",
      "Sold through Link, LLC",
      "sub_synthetic_123",
      "December 25, 2026, 10:30 UTC",
      "Settings > Billing > Cancel plan",
      "Confirm cancellation",
      "Articles L221-18 and L221-21",
      "Withdraw from contract here",
      "Confirm withdrawal",
      "Model withdrawal form",
      "I/We (*) hereby give notice that I/We (*) withdraw",
      "Ordered on (*)/received on (*):",
      "Name of consumer(s):",
      "Address of consumer(s):",
      "Signature of consumer(s) (only if this form is notified on paper):",
      "Articles L224-25-12",
      "SAS Médiation Solution",
      "MS/26/F10D6096",
      "https://www.sasmediationsolution-conso.fr",
      "https://peal.social/legal/terms-of-service",
      "https://peal.social/legal/privacy-policy",
      "https://peal.social/legal/legal-notice",
    ]) {
      expect(rendered.text, `plain text missing: ${required}`).toContain(
        required
      );
    }

    expect(rendered.html).toContain("Article L221-13");
    expect(rendered.html).toContain("SAS M");
    expect(rendered.html).toContain("Model withdrawal form");
    expect(rendered.html).toContain(
      "https://app.peal.social/ws_1/settings/billing"
    );
    expect(rendered.text).not.toMatch(/Peal SAS/iu);

    const hostile = renderEmail({
      kind: "subscriptionContractConfirmed",
      monthlyPriceUsd: "$29.00 USD/month",
      planTier: "Pro",
      settingsUrl: "https://app.peal.social/ws_1/settings/billing",
      startedAtIso: "2026-12-25T10:30:00.000Z",
      subscriptionId: "sub_synthetic_123",
      workspaceName: "<script>alert(1)</script> https://evil.example/phish",
    });

    expect(hostile.html).not.toContain("<script>");
    expect(`${hostile.text}${hostile.html}`).not.toContain("evil.example");
  });

  it("gates Peal SASU corporate mentions and legal links on Peal Cloud operatorFooter", () => {
    const email: PealEmail = {
      kind: "verifyEmail",
      recipientName: "Alex Rivera",
      verifyUrl: "https://api.peal.social/api/auth/verify-email?token=tok_1",
    };

    const selfHosted = renderEmail(email);

    expect(selfHosted.html).not.toContain("133 102 822");
    expect(selfHosted.text).not.toContain("133 102 822");
    expect(selfHosted.html).not.toContain("La Garnache");
    expect(selfHosted.html).not.toContain("privacy-policy");

    const cloud = renderEmail(email, {
      operatorFooter: PEAL_CLOUD_OPERATOR_FOOTER,
    });

    for (const mandatory of [
      "SASU",
      "€1,000",
      "15 rue Paul Verlaine, 85710 La Garnache, France",
      "RCS La Roche-sur-Yon",
      "SIREN 133 102 822",
      "https://peal.social/legal/privacy-policy",
      "https://peal.social/legal/legal-notice",
    ]) {
      expect(cloud.html).toContain(mandatory);
      expect(cloud.text).toContain(mandatory);
    }

    expect(cloud.html).not.toMatch(/Peal SAS(?:\s|$)/iu);
  });

  it("includes GDPR Art. 14 source-of-data disclosure on third-party invitation and review emails", () => {
    const inviteCloud = renderEmail(
      {
        inviterName: "dana@northstar.example",
        inviteUrl: "https://app.peal.social/invite/inv_1",
        kind: "workspaceInvitation",
        role: "editor",
        workspaceName: "Northstar Studio",
      },
      { operatorFooter: PEAL_CLOUD_OPERATOR_FOOTER }
    );

    expect(inviteCloud.html).toContain(
      "entered your email address to invite you to Northstar Studio on Peal"
    );
    expect(inviteCloud.text).toContain("privacy@peal.social");
    expect(inviteCloud.html).toContain(
      "https://peal.social/legal/privacy-policy"
    );

    const inviteSelfHosted = renderEmail({
      inviterName: "dana@northstar.example",
      inviteUrl: "https://peal.internal.example/invite/inv_1",
      kind: "workspaceInvitation",
      role: "editor",
      workspaceName: "Northstar Studio",
    });

    expect(inviteSelfHosted.text).toContain(
      "entered your email address to invite you to Northstar Studio on this Peal instance"
    );
    expect(inviteSelfHosted.text).not.toContain("privacy@peal.social");
    expect(inviteSelfHosted.html).not.toContain("133 102 822");

    const reviewCloud = renderEmail(
      {
        batchTitle: "Week 52",
        kind: "reviewBatchReady",
        postCount: 3,
        reviewUrl: "https://app.peal.social/review/tok_1",
        workspaceName: "Northstar Studio",
      },
      { operatorFooter: PEAL_CLOUD_OPERATOR_FOOTER }
    );

    expect(reviewCloud.html).toContain(
      "a member of Northstar Studio entered your email address to share posts for review on Peal"
    );
    expect(reviewCloud.text).toContain("privacy@peal.social");

    const reviewSelfHosted = renderEmail({
      batchTitle: "Week 52",
      kind: "reviewBatchReady",
      postCount: 3,
      reviewUrl: "https://peal.internal.example/review/tok_1",
      workspaceName: "Northstar Studio",
    });

    expect(reviewSelfHosted.text).toContain(
      "a member of Northstar Studio entered your email address to share posts for review on this Peal instance"
    );
    expect(reviewSelfHosted.text).not.toContain("privacy@peal.social");
    expect(reviewSelfHosted.html).not.toContain("133 102 822");
  });

  it("gives every email a logo, an inbox preview, and the same words in HTML and plain text", () => {
    for (const [name, email] of Object.entries(emailFixtures)) {
      const { html, subject, text } = renderEmail(email, {
        operatorFooter: PEAL_CLOUD_OPERATOR_FOOTER,
      });

      expect(html, name).toContain(
        'src="https://app.peal.social/assets/email/peal-mark-v1.png"'
      );

      const preview =
        /opacity:0;">(?<preview>[^<]*?)&#847;/u.exec(html)?.groups?.[
          "preview"
        ] ?? "";

      expect(preview.length, name).toBeGreaterThan(10);
      expect(preview, name).not.toBe(subject);

      // Links and labels are laid out differently in each form, so compare the rest.
      const words = wordsOf(html);

      for (const line of text.split("\n").filter((row) => row !== "")) {
        const [label = "", ...value] = line.split(": ");

        expect(words, `${name}: ${line}`).toContain(label);

        if (!line.includes("https://")) {
          expect(words, `${name}: ${line}`).toContain(value.join(": "));
        }
      }

      // Dates and IDs are for people.
      expect(text, name).not.toMatch(/\d{4}-\d{2}-\d{2}T/u);
      expect(text, name).not.toMatch(/undefined|null/u);
    }
  });

  it("loads the logo from the instance that sends the email", () => {
    const { html } = renderWith(emailFixtures.verifyEmail, {
      appUrl: "https://peal.internal.example/",
    });

    expect(html).toContain(
      'src="https://peal.internal.example/assets/email/peal-mark-v1.png"'
    );
  });

  it("explains a workspace without a Free allowance apart from one over its limit", () => {
    const over = renderEmail(emailFixtures.accountsPaused);
    const none = renderEmail(emailFixtures.accountsPausedFree);

    expect(over.subject).toBe("2 accounts paused in Northstar Coffee");
    expect(over.text).toContain("Covered by your plan: 3 accounts");
    expect(none.text).toContain("only one of your Free workspaces");
    expect(none.text).not.toContain("Covered by your plan");
  });

  it("keeps a long network answer short", () => {
    const { text } = alertFor([
      { failureReason: "x".repeat(2000), platform: "x", unconfirmed: false },
    ]);

    expect(text).toContain("…");
    expect(text).not.toContain("x".repeat(301));
  });

  it("renders reviewDecisionRecorded escaping untrusted reviewer input and capping long comments", () => {
    const longComment = `Swap hero image to v2 <script>alert(1)</script> https://evil.example/phish ${"a".repeat(350)}`;

    const rendered = renderEmail({
      batchTitle: "Q1 Campaign\r\nBcc: attacker@evil.example",
      comment: longComment,
      decision: "changesRequested",
      kind: "reviewDecisionRecorded",
      postPreview: "<b>Launch post</b>",
      reviewDashboardUrl:
        "https://app.peal.social/ws_1/publish?tab=reviews&batch=rvb_1",
      reviewerName: '<img src="x"> Client <CEO>',
      workspaceName: "Northwind\nAgency",
    });

    expect(rendered.subject).toBe("Changes requested in Northwind Agency");
    expect(rendered.subject).not.toContain("\r");
    expect(rendered.subject).not.toContain("\n");
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).not.toContain('<img src="x">');
    expect(rendered.html).not.toContain("<b>Launch post</b>");
    expect(`${rendered.html}${rendered.text}`).not.toContain("evil.example");
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.text).toContain("Changes requested");
    expect(rendered.text).toContain("Swap hero image to v2");
    expect(rendered.text).toContain("Open Peal to read the full comment.");
    expect(rendered.text).toContain("…");
  });

  it("renders publish warnings email clearly when a post goes live with non-fatal warnings", () => {
    const rendered = renderEmail(emailFixtures.postPublishWarnings);

    expect(rendered.subject).toBe(
      "A post went out with warnings on LinkedIn: Northstar Coffee"
    );
    expect(rendered.text).toContain("The main post is live.");
    expect(rendered.text).toContain(
      "First comment not posted. Reconnect this account to allow Peal to post comments."
    );
    expect(rendered.html).toContain("Open post");
  });
});
