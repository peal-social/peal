import { assert, describe, it } from "@effect/vitest";
import { withheldWhileActingAs } from "../src/Impersonation.ts";

describe("withheldWhileActingAs", () => {
  it("withholds membership, invitation, and organization mutations while staff act as someone", () => {
    for (const permission of [
      "invitation:create",
      "invitation:cancel",
      "member:update",
      "member:delete",
      "organization:update",
      "organization:delete",
      "organization:secure",
      "apiKey:create",
    ]) {
      assert.isTrue(
        withheldWhileActingAs.has(permission),
        `expected ${permission} to be withheld while impersonating`,
      );
    }
    assert.isFalse(withheldWhileActingAs.has("post:read"));
    assert.isFalse(withheldWhileActingAs.has("post:create"));
  });
});
