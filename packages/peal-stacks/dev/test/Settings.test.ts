import { assert, describe, it } from "@effect/vitest";
import { devImages } from "../src/Settings.ts";

describe("the development stack", () => {
  it.each(Object.entries(devImages))("pins %s by tag and digest", (_name, image) => {
    assert.match(image, /^[^@\s]+:[^@\s]*\d[^@\s]*@sha256:[\da-f]{64}$/u);
  });
});
