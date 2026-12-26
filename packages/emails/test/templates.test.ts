import { describe, expect, it } from "bun:test";

import type { PealEmail } from "../src/templates.ts";
import { renderEmail } from "../src/templates.ts";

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
    expect(rendered.html).not.toMatch(/<(?:img|b|i)[ >]/u);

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
    expect(review.text).toContain("5 post(s)");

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
    expect(one.subject).toBe("Publishing alert on x: Northwind Agency");
    expect(one.text).toContain("could not be confirmed live");
    expect(one.text).toContain("Details: The connection dropped");

    const several = alertFor([missing, unconfirmed, missing]);
    expect(several.subject).toBe("Publishing alert: Northwind Agency");
    expect(several.text).toContain("on 3 accounts");
    expect(several.text).toContain(
      "bluesky, 2 accounts, failed to publish: Connection credentials missing"
    );
    expect(several.text).toContain(
      "x, 1 account, could not be confirmed live: The connection dropped"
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
        proposedBy: "an agent or app using API key key_1",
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
        "Proposed by: an agent or app using API key key_1",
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
    expect(rendered.text).toContain("2026-12-23T12:00:00.000Z");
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

    expect(withDate.subject).toBe("Cancellation confirmed — Northwind Studio");
    expect(withDate.text).toContain("Agency");
    expect(withDate.text).toContain("sub_cancel_1");
    expect(withDate.text).toContain("2027-01-23T12:00:00.000Z");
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
      "Subscription confirmation — Northstar Coffee"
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
      "2026-12-25T10:30:00.000Z",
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
});
