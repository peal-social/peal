import { describe, expect, it } from "@effect/vitest";
import {
  connectionRequestOf,
  draftOf,
  isOwnAddress,
  isSandboxAddress,
  isSavable,
  keyNeeded,
  sandboxChosen,
} from "#assistant/connections.ts";
import type { SavedConnection } from "#assistant/connections.ts";

const anthropic: SavedConnection = {
  baseUrl: "https://api.anthropic.com",
  provider: "anthropic",
};

const requestOf = (draft: Parameters<typeof connectionRequestOf>[0]) => {
  const checked = connectionRequestOf(draft);

  return checked._tag === "Request" ? checked.request : checked.key;
};

describe("a provider's form", () => {
  it("starts at the provider's own address, and sends the model's spelling of it", () => {
    const draft = draftOf(null, "openai");

    expect(draft.baseUrl).toBe("https://api.openai.com/v1");
    expect(requestOf({ ...draft, apiKey: " sk-synthetic " })).toStrictEqual({
      address: "https://api.openai.com/v1",
      key: "sk-synthetic",
      provider: "openai",
    });
    expect(requestOf({ ...draft, baseUrl: "https://proxy.example.com/v1/" })).toStrictEqual({
      address: "https://proxy.example.com/v1",
      key: null,
      provider: "openai",
    });
    expect(isOwnAddress("openai", "https://api.openai.com/v1/")).toBeTruthy();
  });

  it("refuses an address before anything is sent, by the model's rules", () => {
    const draft = draftOf(null, "openai-compatible");

    expect(requestOf({ ...draft, baseUrl: "http://ai.example.com" })).toBe("notHttps");
    expect(requestOf({ ...draft, baseUrl: "https://ai.example.com:8443" })).toBe("notHttps");
    expect(requestOf({ ...draft, baseUrl: "https://ai.example.com/?a=1" })).toBe("queryOrFragment");
    expect(requestOf({ ...draft, baseUrl: "not an address" })).toBe("malformed");
    expect(requestOf({ ...draftOf(null, "fal"), baseUrl: "https://other.example" })).toBe(
      "fixedAddress",
    );
  });

  it("keeps the saved key for the same address only", () => {
    const draft = draftOf(anthropic, "anthropic");

    expect(keyNeeded(draft, anthropic)).toBeNull();
    expect(isSavable(draft, anthropic)).toBeTruthy();
    expect(keyNeeded({ ...draft, baseUrl: "https://proxy.example.com" }, anthropic)).toBe(
      "keyAgain",
    );
    expect(keyNeeded(draft, null)).toBe("noKey");
  });
});

describe("Shotstack's sandbox", () => {
  it("sends the sandbox's address once chosen", () => {
    const sandbox = sandboxChosen(draftOf(null, "shotstack"), true);

    expect(isSandboxAddress("shotstack", sandbox.baseUrl)).toBeTruthy();
    expect(requestOf(sandbox)).toStrictEqual({
      address: "https://api.shotstack.io/edit/stage",
      key: null,
      provider: "shotstack",
    });
    expect(sandboxChosen(sandbox, false).baseUrl).toBe("https://api.shotstack.io/edit/v1");
  });
});
