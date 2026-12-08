import { describe, expect, it } from "@effect/vitest";
import { memoryOfInfo } from "../src/EngineMemory.ts";

describe("the server's memory", () => {
  it("is read from the engine's MemTotal, in MiB", () => {
    expect(memoryOfInfo("4105793536\n")).toBe(3915);
    expect(memoryOfInfo("")).toBeUndefined();
    expect(memoryOfInfo("null")).toBeUndefined();
  });
});
