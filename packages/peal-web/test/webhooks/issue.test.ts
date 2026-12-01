import { describe, expect, it } from "@effect/vitest";

import { decodeAnswer, issuedOf } from "#webhooks/issue.ts";

// What the server's webhook routes answer, read: the secret shown once,
// a change done, or the model's refusal by its tag and fields.
describe(issuedOf, () => {
  it("reads the secret a creation or a rotation answers", () => {
    expect(
      issuedOf(
        true,
        decodeAnswer({ endpoint: {}, secret: "whsec_synthetic" }),
        true
      )
    ).toStrictEqual({ _tag: "Secret", secret: "whsec_synthetic" });
  });

  it("reads a change that worked, which answers no secret", () => {
    expect(issuedOf(true, decodeAnswer({ endpoint: {} }), false)).toStrictEqual(
      {
        _tag: "Done",
      }
    );
  });

  it("reads a refusal's fields beside its code", () => {
    expect(
      issuedOf(
        false,
        decodeAnswer({ code: "UrlNotDeliverable", reason: "notPublic" }),
        true
      )
    ).toStrictEqual({
      _tag: "Refused",
      code: "UrlNotDeliverable",
      reason: "notPublic",
    });
    expect(
      issuedOf(
        false,
        decodeAnswer({ code: "TooManySends", retryAfterSeconds: 30 }),
        true
      )
    ).toStrictEqual({
      _tag: "Refused",
      code: "TooManySends",
      retryAfterSeconds: 30,
    });
  });

  it("reads a refusal by its code, and anything unreadable as unknown", () => {
    expect(
      issuedOf(false, decodeAnswer({ code: "InvalidUrl" }), true)
    ).toStrictEqual({
      _tag: "Refused",
      code: "InvalidUrl",
    });
    expect(issuedOf(false, decodeAnswer(null), true)).toStrictEqual({
      _tag: "Refused",
      code: "unknown",
    });
    expect(issuedOf(true, decodeAnswer({ endpoint: {} }), true)).toStrictEqual({
      _tag: "Refused",
      code: "unknown",
    });
  });
});
