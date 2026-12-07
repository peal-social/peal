import { describe, expect, it } from "@effect/vitest";
import { Exit, Option } from "effect";
import { LimitReached } from "peal-domain-publishing/Saved/Saved.aggregate";
import { savedItemErrorOf } from "#settings/saved-item-error.ts";

describe(savedItemErrorOf, () => {
  it("says how many the workspace may keep", () => {
    expect(
      savedItemErrorOf(Exit.fail(LimitReached.make({ kind: "tag", maximum: 100 }))),
    ).toStrictEqual(Option.some({ allowed: 100, key: "tooMany" }));
  });

  it("calls anything else unknown: another error, or a defect", () => {
    expect(savedItemErrorOf(Exit.fail({ _tag: "SomethingNew" }))).toStrictEqual(
      Option.some({ key: "unknown" }),
    );
    expect(savedItemErrorOf(Exit.die("the server is down"))).toStrictEqual(
      Option.some({ key: "unknown" }),
    );
  });
});
