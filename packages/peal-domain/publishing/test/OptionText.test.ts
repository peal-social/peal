import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { maxPostTextLength } from "../src/Rules/PostText.ts";
import { optionsPlatforms, TargetOptionsSchema } from "../src/Rules/TargetOptions.ts";

const takes = Schema.is(TargetOptionsSchema);

describe("a post's options", () => {
  it("take any text a post takes, and no longer", () => {
    assert.isTrue(takes({ platform: "youtube", title: "a".repeat(maxPostTextLength) }));
    assert.isFalse(takes({ platform: "youtube", title: "a".repeat(maxPostTextLength + 1) }));
  });

  it("are offered on the platforms that have them", () => {
    assert.include(optionsPlatforms, "youtube");
    assert.include(optionsPlatforms, "mastodon");
    assert.isTrue(optionsPlatforms.every((platform) => takes({ platform })));
  });
});
