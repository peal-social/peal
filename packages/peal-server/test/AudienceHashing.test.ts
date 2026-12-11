import { createHash } from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  hashAudienceUser,
  hashAudienceUsers,
  normalizeEmail,
  normalizePhone,
  sha256Hex,
} from "../src/Ads/AudienceHashing.ts";

describe("AudienceHashing (server-side SHA-256 PII privacy invariant)", () => {
  it.effect("normalizes and SHA-256 hashes email, phone, and name fields before leaving Peal", () =>
    Effect.gen(function* () {
      const rawEmail = "  Synthetic.Buyer@Example.Invalid  ";
      const rawPhone = "+33 (6) 12-34-56-78";
      const hashed = yield* hashAudienceUser({
        email: rawEmail,
        phone: rawPhone,
        firstName: "Jean-Luc",
        lastName: "Picard ",
        country: " FR ",
        postalCode: "75 001",
      });
      assert.isNotNull(hashed);
      const expectedEmail = createHash("sha256").update(normalizeEmail(rawEmail)).digest("hex");
      const expectedPhone = createHash("sha256").update(normalizePhone(rawPhone)).digest("hex");
      assert.strictEqual(hashed!.emailHash, expectedEmail);
      assert.strictEqual(hashed!.phoneHash, expectedPhone);
      assert.match(hashed!.firstNameHash!, /^[a-f0-9]{64}$/u);
      assert.match(hashed!.lastNameHash!, /^[a-f0-9]{64}$/u);
      assert.match(hashed!.countryHash!, /^[a-f0-9]{64}$/u);
      assert.match(hashed!.postalCodeHash!, /^[a-f0-9]{64}$/u);

      const serialized = JSON.stringify(hashed);
      assert.isFalse(serialized.includes("example.invalid"));
      assert.isFalse(serialized.includes("12345678"));
      assert.isFalse(serialized.includes("picard"));
    }),
  );

  it.effect("preserves already SHA-256 hashed 64-hex digests without double-hashing", () =>
    Effect.gen(function* () {
      const preHashed = yield* sha256Hex("prehashed@example.invalid");
      const out = yield* hashAudienceUser({ email: preHashed });
      assert.strictEqual(out?.emailHash, preHashed);
    }),
  );

  it.effect("drops records with no usable matching identifiers and counts them as invalid", () =>
    Effect.gen(function* () {
      const { hashed, invalidCount } = yield* hashAudienceUsers([
        { email: "valid@example.invalid" },
        { email: "   ", phone: "---" },
      ]);
      assert.strictEqual(hashed.length, 1);
      assert.strictEqual(invalidCount, 1);
    }),
  );
});
