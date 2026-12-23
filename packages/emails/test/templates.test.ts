import { describe, expect, it } from "bun:test";

import { renderEmail } from "../src/templates.ts";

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
      refundedUsd: "$29.00 USD",
      settingsUrl: "https://app.peal.social/ws_1/settings/billing",
      withdrawnAtIso: "2026-12-23T12:00:00.000Z",
      workspaceName: "Northwind Studio",
    });

    expect(rendered.subject).toContain("wdr_20261223_abc123");
    expect(rendered.text).toContain("2026-12-23T12:00:00.000Z");
    expect(rendered.text).toContain("Claire Martin");
    expect(rendered.text).toContain("$29.00 USD");
    expect(rendered.html).toContain("Articles L221-18 and L221-21");
  });
});
