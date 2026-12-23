import { describe, expect, it } from "bun:test";

import { renderEmail } from "../src/templates.ts";

describe("Peal transactional emails", () => {
  it("escapes hostile HTML payloads and rejects non-HTTP CTA links", () => {
    const hostileScheme = ["java", "script:"].join("");

    const rendered = renderEmail({
      currentValue: "$50/day",
      field: "dailyBudget",
      kind: "adChangePendingApproval",
      network: "meta",
      proposedValue: "$75/day",
      rationale: '<script>alert("xss")</script> ROAS > 3x',
      reviewUrl: `${hostileScheme}alert(1)`,
      workspaceName: "Peal <Studio>",
    });

    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).not.toContain(hostileScheme);
    expect(rendered.text).not.toContain(hostileScheme);
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.html).toContain("https://app.peal.social");
    expect(rendered.text).toContain("https://app.peal.social");
    expect(rendered.text).toContain("$50/day -> $75/day");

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
        currentValue: "$50/day",
        field: "dailyBudget",
        kind: "adChangePendingApproval",
        network: testCase.network,
        proposedValue: "$75/day",
        rationale: "Scale top-performing campaign",
        reviewUrl: "https://app.peal.social/ws_1/ads/approvals",
        workspaceName: "Northwind Agency",
      });

      expect(rendered.subject).toContain(testCase.expectedLabel);
      expect(rendered.text).toContain(testCase.expectedLabel);
      expect(rendered.html).toContain(testCase.expectedLabel);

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
