import { describe, expect, it } from "@effect/vitest";

import { confirmationResultOf } from "#auth/email-confirmation.ts";

describe(confirmationResultOf, () => {
  it("reads a confirmation as signed in", () => {
    expect(confirmationResultOf({ data: { status: true }, error: null })).toBe(
      "signedIn"
    );
  });

  it("tells an expired link from one that never worked", () => {
    expect(
      confirmationResultOf({
        data: null,
        error: { code: "TOKEN_EXPIRED", status: 401 },
      })
    ).toBe("expired");
    expect(
      confirmationResultOf({
        data: null,
        error: { code: "INVALID_TOKEN", status: 401 },
      })
    ).toBe("invalid");
  });

  it("reads anything else as a failure to try again", () => {
    expect(confirmationResultOf({ data: null, error: { status: 500 } })).toBe(
      "failed"
    );
  });
});
