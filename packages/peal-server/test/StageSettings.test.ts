import { describe, expect, it } from "@effect/vitest";
import { proxyCommand } from "../src/Docker/Edge.ts";
import { budgetOf } from "../src/Docker/Memory.ts";
import { kindOf, serverEnvironment, settingsOf } from "../src/Docker/Settings.ts";

// What each kind of stage gives the server. The test routes and the fakes
// (the fake platform, the fake ads network) are a developer's stage's only:
// a server's stage reaches real accounts.

describe("the stages' settings", () => {
  it("turn the test routes, the fake platform and the fake ads network on for a developer's stage", () => {
    const local = serverEnvironment(settingsOf("live_synthetic_checkout"));
    expect(local["PEAL_TEST_ROUTES"]).toBe("on");
    expect(local["PEAL_FAKE_PLATFORM"]).toBe("on");
    expect(local["PEAL_ADS"]).toBe("spend");
    expect(local["PEAL_ADS_NETWORKS"]).toBe("meta");
  });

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

  it("leave the web app to a server's stage: a developer's stage has no edge to reach it by", () => {
    expect(settingsOf("live_synthetic_checkout").web).toBe(false);
    expect(settingsOf("production").web).toBe(true);
  });

  it("run the web app, the site, the static docs and the blog on the sandbox, within three quarters of a 4 GB server", () => {
    const sandbox = settingsOf("sandbox");
    expect(sandbox.web).toBe(true);
    expect(sandbox.site).toBe(true);
    expect(sandbox.docs).toBe("static");
    expect(sandbox.blog).toBe(true);
    expect(budgetOf(sandbox, 4096).stack).toBeLessThanOrEqual(3072);
  });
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
  });

  it("reaches a server's engine where PEAL_DOCKER_HOST names one, and keeps a short-link base of its own", () => {
    const settings = settingsOf("ours", {
      ...given,
      PEAL_DOCKER_HOST: "ssh://ops@peal.example.com",
      SHORT_LINK_BASE: "https://go.example.com/",
      SITE_URL: "https://example.com",
      DOCS_URL: "https://docs.example.com",
    });
    expect(settings.engine).toBe("ssh");
    expect(settings.shortLinkBase).toBe("https://go.example.com/");
    expect(settings.siteUrl).toBe("https://example.com");
    expect(settings.docsUrl).toBe("https://docs.example.com");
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
