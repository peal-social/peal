// The seed sets up an empty database's schema: one posts collection with
// the fields the pages read, comments off, and no content.
import { readFileSync } from "node:fs";
import path from "node:path";

import { validateSeed } from "emdash";
import { describe, expect, it } from "vitest";

const raw: unknown = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "../seed/seed.json"), "utf-8")
);

describe("the seed", () => {
  it("is valid for EmDash", () => {
    expect(validateSeed(raw)).toMatchObject({ valid: true });
  });
});
