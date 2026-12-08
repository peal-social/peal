import { describe, expect, it } from "@effect/vitest";
import { Exit, Option } from "effect";
import { StaffRefused, StaffUnreachable } from "#api/staff.ts";
import { createTranslator } from "#i18n/translator.ts";
import {
  classifyStaffFailure,
  staffErrorKey,
  staffErrorKeyOfTag,
  wordStaffFailure,
  wordStaffTag,
} from "#staff/errors.ts";

const refused = (tag: string, status = 409) =>
  new StaffRefused({ status, tag }).pipe(Exit.fail, staffErrorKey);

describe(staffErrorKey, () => {
  it("reads anything else as unknown: a refusal it does not word, or no answer", () => {
    expect(Option.getOrNull(refused("SomethingNew"))).toBe("unknown");
    expect(Option.getOrNull(staffErrorKey(Exit.fail(new StaffUnreachable({ cause: null }))))).toBe(
      "unknown",
    );
  });

  it("maps staff domain and account refusal tags to their Staff.errors catalogue keys", () => {
    expect(Option.getOrNull(refused("StaffOnly", 403))).toBe("notStaff");
    expect(Option.getOrNull(refused("SecondStepRequired", 403))).toBe("twoStepRequired");
    expect(Option.getOrNull(refused("NotOfficer", 403))).toBe("notOfficer");
    expect(Option.getOrNull(refused("LinkNotFound", 404))).toBe("linkGone");
    expect(Option.getOrNull(refused("NotBillingWorkspace", 409))).toBe("notBillingWorkspace");
    expect(Option.getOrNull(refused("CreditProblemNotFound", 404))).toBe("creditProblemGone");
    expect(Option.getOrNull(refused("RequestAlreadyAnswered", 409))).toBe("answeredAlready");
    expect(Option.getOrNull(refused("InvalidPeriod", 400))).toBe("invalidPeriod");
    expect(Option.getOrNull(refused("OwnAccount", 409))).toBe("self");
    expect(Option.getOrNull(refused("StaffAccount", 409))).toBe("staff");
    expect(Option.getOrNull(refused("AccountBanned", 409))).toBe("banned");
    expect(Option.getOrNull(refused("AccountNotBanned", 409))).toBe("notBanned");
    expect(Option.getOrNull(refused("BanEnded", 409))).toBe("expired");
    expect(Option.getOrNull(refused("UserNotFound", 404))).toBe("gone");
    expect(staffErrorKeyOfTag("InvalidPeriod")).toBe("invalidPeriod");
  });

  it("words staff tags via Staff.errors first, shared Refusals second, and Staff.errors.unknown last", () => {
    const en = createTranslator("en");
    const fr = createTranslator("fr");

    expect(wordStaffTag("NotOfficer", en)).toBe(en.t("Staff.errors.notOfficer"));
    expect(wordStaffTag("NotOfficer", fr)).toBe(fr.t("Staff.errors.notOfficer"));
    expect(wordStaffTag("WorkspaceNotFound", en)).toBe(en.t("Refusals.WorkspaceNotFound"));
    expect(wordStaffTag("InvalidCursor", fr)).toBe(fr.t("Refusals.InvalidCursor"));
    expect(wordStaffTag("UnmappedRefusal", en)).toBe(en.t("Staff.errors.unknown"));
  });

  it("classifies and words StaffFailure values from HTTP staff routes", () => {
    const en = createTranslator("en");

    expect(classifyStaffFailure(new StaffRefused({ status: 409, tag: "OwnAccount" }))).toEqual({
      key: "self",
      tag: "OwnAccount",
    });
    expect(wordStaffFailure(new StaffRefused({ status: 409, tag: "OwnAccount" }), en)).toBe(
      en.t("Staff.errors.self"),
    );
    expect(wordStaffFailure(new StaffRefused({ status: 404, tag: "WorkspaceNotFound" }), en)).toBe(
      en.t("Refusals.WorkspaceNotFound"),
    );
    expect(wordStaffFailure(new StaffUnreachable({ cause: null }), en)).toBe(
      en.t("Staff.errors.unknown"),
    );
  });
});
