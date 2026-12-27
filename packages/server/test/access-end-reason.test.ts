import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { accessEndReason } from "../src/mail/AccessEndReason.ts";

describe("why an account needs a new sign-in", () => {
  const endsAt = DateTime.makeUnsafe("2027-01-05T09:07:00Z");

  it("gives the date in words, and says when Peal tried to renew the access", () => {
    expect(accessEndReason({ endsAt, isEnded: false })).toBe(
      "Peal's access to this account ends on January 5, 2027, 09:07 UTC.",
    );
    expect(accessEndReason({ endsAt, isEnded: true, renewalFailed: true })).toBe(
      "Peal's access to this account ended on January 5, 2027, 09:07 UTC. Peal couldn't renew it.",
    );
  });
});
