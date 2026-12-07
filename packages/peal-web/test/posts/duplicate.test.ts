import { describe, expect, it } from "@effect/vitest";
import { mayDuplicate } from "#posts/duplicate.ts";

describe(mayDuplicate, () => {
  it("asks for both reading and creating posts", () => {
    expect(mayDuplicate(["post:read", "post:create"])).toBeTruthy();
    expect(mayDuplicate(["post:read"])).toBeFalsy();
    expect(mayDuplicate(["post:create"])).toBeFalsy();
  });
});
