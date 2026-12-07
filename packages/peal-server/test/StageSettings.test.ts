import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { proxyCommand } from "../src/Docker/Edge.ts";
import { budgetOf } from "../src/Docker/Memory.ts";
import { kindOf, serverEnvironment, settingsOf } from "../src/Docker/Settings.ts";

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

describe("a self-hoster's stage", () => {
  const given = {
    PEAL_STAGE_KIND: "self-host",
    PUBLIC_URL: "https://peal.example.com/",
    MAIL_FROM: "Peal <notifications@example.com>",
  };

  it("is any stage the operator marks self-host, but Peal's own", () => {
    expect(kindOf("ours", given)).toBe("self-host");
    expect(kindOf("ours", {})).toBe("local");
    expect(kindOf("production", given)).toBe("production");
  });

  it("takes its addresses and sender from the operator's settings, and runs the web app behind its own proxy", () => {
    const settings = settingsOf("ours", given);
    expect(settings).toMatchObject({
      kind: "self-host",
      engine: "current",
      publicUrl: "https://peal.example.com",
      // Under /api, which the web app forwards to the Api.
      shortLinkBase: "https://peal.example.com/api/l/",
      mailFrom: "Peal <notifications@example.com>",
      proxy: true,
      tunnel: false,
      web: true,
      devServices: false,
      testRoutes: false,
      emailVerification: true,
      keepData: true,
    });
    const environment = serverEnvironment(settings);
    expect(environment["PUBLIC_URL"]).toBe("https://peal.example.com");
    expect(environment["PEAL_TEST_ROUTES"]).toBe("off");
    expect(environment["PEAL_FAKE_PLATFORM"]).toBe("off");
    expect(environment["PEAL_MAIL_IDENTITY"]).toBeUndefined();
    expect(environment["PEAL_MAIL_IDENTITY_FR"]).toBeUndefined();
  });

  it("refuses to deploy without the address people reach it at, or a sender", () => {
    expect(() =>
      settingsOf("ours", { PEAL_STAGE_KIND: "self-host", MAIL_FROM: given.MAIL_FROM }),
    ).toThrow("PUBLIC_URL");
    expect(() =>
      settingsOf("ours", { PEAL_STAGE_KIND: "self-host", PUBLIC_URL: given.PUBLIC_URL }),
    ).toThrow("MAIL_FROM");
    expect(() => settingsOf("ours", { ...given, PUBLIC_URL: "peal.example.com" })).toThrow(
      "PUBLIC_URL",
    );
  });

  it("gives its proxy a share of the server's memory", () => {
    const withProxy = budgetOf(settingsOf("ours", given), 8192).stack;
    const without = budgetOf(settingsOf("ours", { ...given, PEAL_STAGE_KIND: "" }), 8192).stack;
    expect(withProxy).toBeGreaterThan(without);
  });

  it("puts Caddy in front of the web app, at the address people reach, in words free of spaces", () => {
    const command = proxyCommand(settingsOf("ours", given).publicUrl);
    expect(command).toStrictEqual([
      "caddy",
      "reverse-proxy",
      "--from",
      "https://peal.example.com",
      "--to",
      "http://web:3001",
    ]);
    expect(command.some((word) => word.includes(" "))).toBe(false);
  });
});
