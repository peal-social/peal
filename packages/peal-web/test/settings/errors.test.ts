import { describe, expect, it } from "@effect/vitest";
import { Cause, Exit, Option } from "effect";
import { apiErrorKey, settingsErrorKey } from "#settings/errors.ts";

describe(settingsErrorKey, () => {
  it("explains a plan with no room for one more member", () => {
    expect(settingsErrorKey({ code: "MEMBER_LIMIT_REACHED", status: 402 })).toBe("memberLimit");
  });

  it("asks to wait when Better Auth limits the rate", () => {
    expect(settingsErrorKey({ status: 429 })).toBe("tooManyRequests");
  });

  it("tells the day's invitation emails from rate limiting", () => {
    expect(settingsErrorKey({ code: "DAILY_INVITATION_LIMIT_REACHED", status: 429 })).toBe(
      "invitationsToday",
    );
  });
});

describe(apiErrorKey, () => {
  it("calls anything but the API's errors unknown", () => {
    expect(apiErrorKey(Exit.failCause(Cause.die("offline")))).toStrictEqual(Option.some("unknown"));
  });
});
