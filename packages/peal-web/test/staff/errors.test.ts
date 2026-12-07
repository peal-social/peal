import { describe, expect, it } from "@effect/vitest";
import { Exit, Option } from "effect";
import { StaffRefused, StaffUnreachable } from "#api/staff.ts";
import { staffErrorKey } from "#staff/errors.ts";

const refused = (tag: string, status = 409) =>
  new StaffRefused({ status, tag }).pipe(Exit.fail, staffErrorKey);

describe(staffErrorKey, () => {
  it("reads anything else as unknown: a refusal it does not word, or no answer", () => {
    expect(Option.getOrNull(refused("SomethingNew"))).toBe("unknown");
    expect(Option.getOrNull(staffErrorKey(Exit.fail(new StaffUnreachable({ cause: null }))))).toBe(
      "unknown",
    );
  });
});
