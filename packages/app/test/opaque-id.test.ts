import { assert, it } from "@effect/vitest";
import { nextOpaqueId } from "../src/api/OpaqueId.ts";

it("gives two people who save in the same millisecond different IDs", () => {
  // Every tab starts from nothing, so the clock is the only thing two people share.
  const ids = Array.from({ length: 500 }, () => nextOpaqueId("post"));
  const randomParts = ids.map((id) => id.split("_").at(-1));

  assert.strictEqual(new Set(randomParts).size, ids.length);
  assert.isTrue(ids.every((id) => /^post_\d+_[0-9a-f]{12}$/u.test(id)));
});
