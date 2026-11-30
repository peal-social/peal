import { describe, expect, it } from "@effect/vitest";
import { serverEnvironment, settingsOf } from "../src/Docker/Settings.ts";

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

  it.each(["sandbox", "production"])("keep every test route and fake off on the %s stage", (stage) => {
    const environment = serverEnvironment(settingsOf(stage));
    expect(environment["PEAL_TEST_ROUTES"]).toBe("off");
    expect(environment["SHORT_LINKS_TEST_ROUTES"]).toBe("off");
    expect(environment["PEAL_FAKE_PLATFORM"]).toBe("off");
    expect(environment["PEAL_ADS"]).toBeUndefined();
  });

  it("leave the web app to a server's stage: a developer's stage has no edge to reach it by", () => {
    expect(settingsOf("live_synthetic_checkout").web).toBe(false);
    expect(settingsOf("production").web).toBe(true);
  });
});
