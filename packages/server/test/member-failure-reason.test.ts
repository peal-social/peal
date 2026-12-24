import { describe, expect, it } from "@effect/vitest";
import { redactMemberReason } from "../src/workers/WorkerMetrics.ts";

describe("failure reasons members read", () => {
  it("keeps an ordinary message as the network wrote it", () => {
    for (const reason of [
      "Error validating access token: Session has expired on Tuesday, 15-Dec-26.",
      "Invalid OAuth access token: Cannot parse access token",
      "This app needs basic access to publish. Ask owner@peal.example to approve it.",
      "Password: must be changed before you can post",
    ]) {
      expect(redactMemberReason(reason)).toBe(reason);
    }
  });

  it("takes out credentials and presigned addresses", () => {
    const signed =
      "https://s3.peal.example/b/hero.png?X-Amz-Credential=AKIA_TEST&X-Amz-Signature=deadbeef";
    const secrets = [
      [`Can't read ${signed}`, "deadbeef"],
      [`Can't read ${encodeURIComponent(signed)}`, "deadbeef"],
      ["GET https://graph.example/me?access_token=abc123 failed", "abc123"],
      ["access_token=synthetic0123456789abcdef is invalid", "synthetic0123456789abcdef"],
      ["Sent Authorization: Bearer synthetic0123456789abcdef", "synthetic0123456789abcdef"],
      ["Key peal_sk_synthetic01 was refused", "peal_sk_synthetic01"],
    ] as const;
    for (const [reason, secret] of secrets) {
      const shown = redactMemberReason(reason);
      expect(shown).not.toContain(secret);
      expect(shown).toContain("[redacted");
    }
    expect(redactMemberReason(`Can't read ${signed}`)).toContain(
      "https://s3.peal.example/b/hero.png",
    );
  });
});
