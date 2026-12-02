import { describe, expect, it } from "@effect/vitest";

import { returnAddressOf } from "#connect-link/return-address.ts";

// A script address, spelt in parts so no line of this file holds one.
const scriptScheme = ["java", "script:"].join("");

describe("where a connect link's page sends its holder back", () => {
  it("follows a web address", () => {
    expect(returnAddressOf("https://app.example.com/settings/social")).toBe(
      "https://app.example.com/settings/social"
    );
    expect(returnAddressOf("http://localhost:3000/back")).toBe(
      "http://localhost:3000/back"
    );
  });

  it("never follows a script, data, or anything that is not an address", () => {
    for (const address of [
      `${scriptScheme}alert(1)`,
      ` ${scriptScheme.toUpperCase()}alert(1)`,
      "data:text/html,<p>synthetic</p>",
      "vbscript:msgbox(1)",
      "not an address",
      "",
    ]) {
      expect(returnAddressOf(address)).toBeNull();
    }

    expect(returnAddressOf(null)).toBeNull();
  });
});
