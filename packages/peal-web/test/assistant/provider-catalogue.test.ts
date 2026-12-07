import { describe, expect, it } from "@effect/vitest";
import {
  capabilityOrder,
  defaultAddressOf,
  isAnotherProvider,
  modelsFor,
  offers,
  providerOrder,
  takesModel,
} from "#assistant/provider-catalogue.ts";

// The settings list every provider of the assistant model once, at an HTTPS
// address the server would take, with models to start from.
describe("the providers the settings offer", () => {
  it("reaches each named provider on HTTPS, and offers a model for each use that takes one", () => {
    for (const provider of providerOrder.filter((each) => !isAnotherProvider(each))) {
      const address = defaultAddressOf(provider) ?? "";

      expect(new URL(address).protocol).toBe("https:");
      expect(address.endsWith("/")).toBeFalsy();

      for (const capability of capabilityOrder) {
        expect(modelsFor(provider, capability).length > 0).toBe(
          offers(provider, capability) && takesModel(capability),
        );
      }
    }

    expect(defaultAddressOf("openai-compatible")).toBeNull();
    expect(modelsFor("openai-compatible", "text")).toStrictEqual([]);
  });
});
