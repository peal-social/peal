import { describe, expect, it } from "@effect/vitest";
import { Exit, Option } from "effect";

import { StaffRefused, StaffUnreachable } from "#api/staff.ts";
import { staffErrorKey } from "#staff/errors.ts";

const refused = (tag: string, status = 409) =>
  staffErrorKey(Exit.fail(new StaffRefused({ status, tag })));

describe(staffErrorKey, () => {
  it("names nothing when the action worked", () => {
    expect(staffErrorKey(Exit.void)).toStrictEqual(Option.none());
  });

  it("explains each model's refusal by its tag", () => {
    expect(
      [
        "StaffOnly",
        "Unauthorized",
        "SecondStepRequired",
        "NotOfficer",
        "LinkNotFound",
        "NotBillingWorkspace",
        "CreditProblemNotFound",
        "RequestAlreadyAnswered",
        "InvalidPeriod",
      ].map((tag) => Option.getOrNull(refused(tag)))
    ).toStrictEqual([
      "notStaff",
      "notStaff",
      "twoStepRequired",
      "notOfficer",
      "linkGone",
      "notBillingWorkspace",
      "creditProblemGone",
      "answeredAlready",
      "invalidPeriod",
    ]);
  });

  it("reads anything else as unknown: a refusal it does not word, or no answer", () => {
    expect(Option.getOrNull(refused("SomethingNew"))).toBe("unknown");
    expect(
      Option.getOrNull(
        staffErrorKey(Exit.fail(new StaffUnreachable({ cause: null })))
      )
    ).toBe("unknown");
  });
});
