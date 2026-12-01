import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { maxStaffReasonLength, StaffReason } from "../src/StaffReason.ts";

const decode = Schema.decodeUnknownOption(StaffReason);

describe("a staff reason", () => {
  it("is some text, without the spaces around it", () => {
    expect(decode("Reported as phishing")).toStrictEqual(Option.some("Reported as phishing"));
    expect(Option.isNone(decode(" Reported "))).toBe(true);
  });

  it("is never empty nor longer than its limit", () => {
    expect(Option.isNone(decode(""))).toBe(true);
    expect(Option.isNone(decode("x".repeat(maxStaffReasonLength + 1)))).toBe(true);
    expect(Option.isSome(decode("x".repeat(maxStaffReasonLength)))).toBe(true);
  });
});
