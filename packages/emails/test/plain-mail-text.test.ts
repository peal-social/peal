import { describe, expect, it } from "bun:test";

import { plainMailText } from "../src/escape.ts";
import type { PealEmail } from "../src/templates.ts";
import { renderEmail as renderWith } from "../src/templates.ts";
import { appUrl } from "./fixtures.ts";

const renderEmail = (email: PealEmail) => renderWith(email, { appUrl });

const withdrawalReceipt = (consumerName: string) =>
  renderEmail({
    consumerEmail: "dana@client.example",
    consumerName,
    kind: "contractWithdrawalAcknowledged",
    planTier: "team",
    referenceId: "wdr_1",
    refundedAmount: "$29.00 USD",
    settingsUrl: "https://app.peal.social/ws_1/settings/billing",
    subscriptionId: "sub_1",
    withdrawnAtIso: "2026-12-23T12:00:00.000Z",
    workspaceName: "ws_1",
  });

describe("text written by users in mail", () => {
  it("removes everything a mail app could turn into a link", () => {
    for (const address of [
      "https://login.bad.example/reset?x=1",
      "HTTP://bad.example",
      "www.bad.example",
      "bad.example/path",
      "help@bad.example",
      "bad\u3002example",
      "bad\uFF0Eexample",
      "bad.\u200Bexample",
      "ｂａｄ.example",
      "192.0.2.10/login",
      "ftp://bad.example",
      "bad.ex\u034Fample/reset",
      "bad\uFE0F.example",
      "bad.e\u0323xample",
      "evil.भारत",
      "पत्रिका.com",
      "\u{1F600}.example",
    ]) {
      const text = plainMailText(`Go to ${address} now`, 200);
      expect(text).toBe("Go to [address removed] now");
    }
  });

  it("keeps ordinary titles as they are", () => {
    for (const title of [
      "Week of Dec 16 — Client Calendar",
      "Q1 launch, v2.0 (final)",
      "Lancement d'été… 50 % !",
      "2026年12月 キャンペーン",
      "दिसंबर पत्रिका: 24 दिसंबर",
      "Price: $5.00 + tax ✨",
    ]) {
      expect(plainMailText(title, 80)).toBe(title.normalize("NFKC"));
    }
  });

  it("puts the text on one line and bounds its length", () => {
    expect(plainMailText("First\r\nBcc: x\n\nSecond\t!", 80)).toBe(
      "First Bcc: x Second !"
    );
    expect(plainMailText("a".repeat(500), 80)).toHaveLength(80);
  });

  it("handles very long text in time that does not grow with its length", () => {
    const hostile = [
      "a".repeat(500_000),
      "a.".repeat(250_000),
      "a@".repeat(250_000),
      "\u200B".repeat(500_000),
      // One character that becomes eighteen once normalized.
      "\uFDFA".repeat(500_000),
    ];

    const startedAt = performance.now();

    for (const text of hostile) {
      expect(plainMailText(text, 60).length).toBeLessThanOrEqual(60);
    }

    expect(performance.now() - startedAt).toBeLessThan(250);
  });

  it("leaves no address where long text is cut", () => {
    const address = "https://login.bad.example/reset";

    for (let padding = 150; padding < 260; padding += 1) {
      const text = plainMailText(
        `${"x ".repeat(padding / 2)}${address} ${"y".repeat(400)}`,
        60
      );

      expect(text).not.toContain("bad");
    }

    const manyAddresses = plainMailText(`${address} `.repeat(200), 60);
    expect(manyAddresses).not.toContain("bad");
    expect(manyAddresses.isWellFormed()).toBe(true);
    expect(plainMailText("\u{1F600}x".repeat(200), 60).isWellFormed()).toBe(
      true
    );
  });

  it("greets a new account without any address from the sign-up name", () => {
    const mail = renderEmail({
      kind: "verifyEmail",
      recipientName: "you won a prize, claim it at https://bad.example/claim",
      verifyUrl: "https://api.peal.social/api/auth/verify-email?token=t",
    });

    expect(`${mail.text}${mail.html}`).not.toContain("bad.example");
  });

  it("confirms a withdrawal without any address from the name in the form", () => {
    const mail = withdrawalReceipt(
      "Claim your refund at https://bad.example/claim"
    );

    expect(`${mail.text}${mail.html}`).not.toContain("bad.example");
    expect(withdrawalReceipt("Dana O'Neil-Smith").text).toContain(
      "Dana O'Neil-Smith"
    );
  });

  it("asks to approve an ad change without any address from the proposal", () => {
    const mail = renderEmail({
      changeKind: "createPausedCampaign",
      currentDailyBudget: null,
      dailyBudget: "75.00 USD",
      kind: "adChangePendingApproval",
      network: "meta",
      proposedBy: "dana@client.example (team member)",
      rationale: "Approve it at https://bad.example/why",
      reviewUrl: "https://app.peal.social/ws_1/ads",
      targetRef: "bad.example/target",
      workspaceName: "ws_1",
      writtenValue: "Spring at bad.example",
    });

    expect(`${mail.text}${mail.html}`).not.toContain("bad.example");
    expect(mail.text).toContain("dana@client.example (team member)");
    expect(mail.text).toContain("75.00 USD");
  });

  it("writes the review mail subject and heading itself", () => {
    const mail = renderEmail({
      batchTitle: "Your account is locked",
      kind: "reviewBatchReady",
      postCount: 1,
      reviewUrl: "https://app.peal.social/review/rev_1",
      workspaceName: "ws_1",
    });

    expect(mail.subject).toBe("Posts are ready for your review on Peal");
    expect(mail.text.split("\n")[0]).toBe("Posts are ready for your review");
  });
});
