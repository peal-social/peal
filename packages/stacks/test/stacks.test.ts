import { assert, describe, it } from "@effect/vitest";
import { AppStack, GlobalStack, SiteStack, stackNames, TelemetryStack } from "../src/index.ts";

describe("@peal/stacks Alchemy IaE definitions", () => {
  it("declares all 4 production Alchemy stacks with canonical names", () => {
    assert.deepEqual([...stackNames], ["app", "site", "telemetry", "global"]);
    assert.equal(AppStack.stackName, "PealApp");
    assert.equal(SiteStack.stackName, "PealSite");
    assert.equal(TelemetryStack.stackName, "PealTelemetry");
    assert.equal(GlobalStack.stackName, "PealGlobal");
  });
});
