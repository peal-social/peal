import { describe, expect, it } from "bun:test";

import { plainMailText } from "../src/escape.ts";
import { renderEmail } from "../src/templates.ts";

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

  it("greets a new account without any address from the sign-up name", () => {
    const mail = renderEmail({
      kind: "verifyEmail",
      recipientName: "you won a prize, claim it at https://bad.example/claim",
      verifyUrl: "https://api.peal.social/api/auth/verify-email?token=t",
    });

    expect(`${mail.text}${mail.html}`).not.toContain("bad.example");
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
