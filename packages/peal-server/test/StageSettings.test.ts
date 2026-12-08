import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { budgetOf } from "../src/Docker/Memory.ts";
import { serverEnvironment, settingsOf } from "../src/Docker/Settings.ts";

// What each kind of stage gives the server. The test routes and the fakes
// (the fake platform, the fake ads network) are a developer's stage's only:
// a server's stage reaches real accounts.

describe("the stages' settings", () => {
  it.each(["sandbox", "production"])(
    "keep every test route and fake off on the %s stage",
    (stage) => {
      const environment = serverEnvironment(settingsOf(stage));
      expect(environment["PEAL_TEST_ROUTES"]).toBe("off");
      expect(environment["SHORT_LINKS_TEST_ROUTES"]).toBe("off");
      expect(environment["PEAL_FAKE_PLATFORM"]).toBe("off");
      expect(environment["PEAL_ADS"]).toBeUndefined();
    },
  );

  it("run the web app, the site, the static docs and the blog on the sandbox, within three quarters of a 4 GB server", () => {
    const sandbox = settingsOf("sandbox");
    expect(sandbox.web).toBe(true);
    expect(sandbox.site).toBe(true);
    expect(sandbox.docs).toBe("static");
    expect(sandbox.blog).toBe(true);
    expect(budgetOf(sandbox, 4096).stack).toBeLessThanOrEqual(3072);
  });

  it.each(["en", "fr"])(
    "match the %s legal pages in the company identity under Peal's emails",
    (locale) => {
      const legal = join(
        new URL("../..", import.meta.url).pathname,
        "peal-site",
        "src",
        "content",
        "legal",
        locale,
      );
      const environment = serverEnvironment(settingsOf("production"));
      const facts = [
        "Peal",
        "15 rue Paul Verlaine, 85710 La Garnache, France",
        "La Roche-sur-Yon",
        "133 102 822",
      ];
      for (const page of ["terms.md", "privacy.md"]) {
        const words = readFileSync(join(legal, page), "utf8")
          .replaceAll("\u00a0", " ")
          .replaceAll("\u202f", " ");
        for (const fact of facts) expect(words).toContain(fact);
      }
      for (const line of [
        environment["PEAL_MAIL_IDENTITY"],
        environment["PEAL_MAIL_IDENTITY_FR"],
      ]) {
        for (const fact of facts) expect(line).toContain(fact);
      }
    },
  );
});
