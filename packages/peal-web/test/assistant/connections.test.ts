import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";

import {
  connectionErrorKey,
  connectionRequestOf,
  connectionsOf,
  draftOf,
  isOwnAddress,
  isSandboxAddress,
  isSavable,
  keyNeeded,
  providerChosen,
  sandboxAddressOf,
  sandboxChosen,
} from "#assistant/connections.ts";
import type { SavedConnection } from "#assistant/connections.ts";
import {
  choicesOf,
  modelErrorKey,
  providerChoicesFor,
  startingModelOf,
} from "#assistant/models.ts";

const anthropic: SavedConnection = {
  baseUrl: "https://api.anthropic.com",
  provider: "anthropic",
};

const compatible: SavedConnection = {
  baseUrl: "https://ai.example.com/v1",
  provider: "openai-compatible",
};

const requestOf = (draft: Parameters<typeof connectionRequestOf>[0]) => {
  const checked = connectionRequestOf(draft);

  return checked._tag === "Request" ? checked.request : checked.key;
};

describe("the providers the model reads", () => {
  it("lists the connections in the settings' order, with their address", () => {
    expect(
      connectionsOf({
        anthropic: { address: "https://api.anthropic.com" },
        "openai-compatible": { address: "https://ai.example.com/v1" },
      })
    ).toStrictEqual([anthropic, compatible]);
  });

  it("gives every use a row, the choice where one was made", () => {
    const rows = choicesOf({ text: { model: "m", provider: "anthropic" } });

    expect(rows.map(({ capability }) => capability)).toStrictEqual([
      "text",
      "image",
      "video",
      "speech",
      "transcription",
      "composition",
    ]);
    expect(rows[0]).toStrictEqual({
      capability: "text",
      model: "m",
      provider: "anthropic",
      serverModel: true,
    });
    expect(rows[2]?.serverModel).toBeFalsy();
  });
});

describe("a provider's form", () => {
  it("starts at the provider's own address, and sends the model's spelling of it", () => {
    const draft = draftOf(null, "openai");

    expect(draft.baseUrl).toBe("https://api.openai.com/v1");
    expect(requestOf({ ...draft, apiKey: " sk-synthetic " })).toStrictEqual({
      address: "https://api.openai.com/v1",
      key: "sk-synthetic",
      provider: "openai",
    });
    expect(
      requestOf({ ...draft, baseUrl: "https://proxy.example.com/v1/" })
    ).toStrictEqual({
      address: "https://proxy.example.com/v1",
      key: null,
      provider: "openai",
    });
    expect(isOwnAddress("openai", "https://api.openai.com/v1/")).toBeTruthy();
  });

  it("refuses an address before anything is sent, by the model's rules", () => {
    const draft = draftOf(null, "openai-compatible");

    expect(requestOf({ ...draft, baseUrl: "http://ai.example.com" })).toBe(
      "notHttps"
    );
    expect(
      requestOf({ ...draft, baseUrl: "https://ai.example.com:8443" })
    ).toBe("notHttps");
    expect(
      requestOf({ ...draft, baseUrl: "https://ai.example.com/?a=1" })
    ).toBe("queryOrFragment");
    expect(requestOf({ ...draft, baseUrl: "not an address" })).toBe(
      "malformed"
    );
    expect(
      requestOf({ ...draftOf(null, "fal"), baseUrl: "https://other.example" })
    ).toBe("fixedAddress");
  });

  it("fills in another provider's address when one is picked, and leaves another provider's to type", () => {
    expect(providerChosen(draftOf(null, "openai"), "mistral").baseUrl).toBe(
      "https://api.mistral.ai/v1"
    );
    expect(
      providerChosen(draftOf(null, "openai"), "openai-compatible").baseUrl
    ).toBe("");
    expect(isSavable(draftOf(null, "openai-compatible"), null)).toBeFalsy();
  });

  it("keeps the saved key for the same address only", () => {
    const draft = draftOf(anthropic, "anthropic");

    expect(keyNeeded(draft, anthropic)).toBeNull();
    expect(isSavable(draft, anthropic)).toBeTruthy();
    expect(
      keyNeeded({ ...draft, baseUrl: "https://proxy.example.com" }, anthropic)
    ).toBe("keyAgain");
    expect(keyNeeded(draft, null)).toBe("noKey");
  });

  it("says why a save failed, from the model's and the key route's refusals", () => {
    expect(
      connectionErrorKey(
        Option.some({ _tag: "AddressRejected", problem: "credentials" })
      )
    ).toBe("credentials");
    expect(
      connectionErrorKey(
        Option.some({ _tag: "AddressRefused", reason: "notPublic" })
      )
    ).toBe("notPublic");
  });

  it("says why the key route refused, and words anything else generically", () => {
    expect(connectionErrorKey(Option.some({ _tag: "KeyRequired" }))).toBe(
      "keyRequired"
    );
    expect(connectionErrorKey(Option.some({ _tag: "KeysNotConfigured" }))).toBe(
      "notConfigured"
    );
    expect(connectionErrorKey(Option.some({ _tag: "MissingPermission" }))).toBe(
      "forbidden"
    );
    expect(connectionErrorKey(Option.none())).toBe("generic");
  });
});

describe("a use's choice", () => {
  it("offers the connected providers that offer the use", () => {
    expect(providerChoicesFor("text", [compatible, anthropic])).toStrictEqual([
      "anthropic",
      "openai-compatible",
    ]);
    expect(providerChoicesFor("image", [compatible, anthropic])).toStrictEqual([
      "openai-compatible",
    ]);
  });

  it("starts with the model it had there, else the catalogue's first, else none", () => {
    expect(
      startingModelOf("anthropic", "text", {
        model: "claude-haiku-5-5",
        provider: "anthropic",
      })
    ).toBe("claude-haiku-5-5");
    expect(
      startingModelOf("openai", "image", { model: null, provider: null })
    ).toBe("gpt-image-2.6-flare");
    expect(
      startingModelOf("openai-compatible", "text", {
        model: null,
        provider: null,
      })
    ).toBeNull();
  });

  it("says why a choice failed", () => {
    expect(modelErrorKey(Option.some({ _tag: "ProviderNotConnected" }))).toBe(
      "notConnected"
    );
    expect(modelErrorKey(Option.some({ _tag: "UseNotOffered" }))).toBe(
      "notOffered"
    );
    expect(modelErrorKey(Option.some({ _tag: "ImpersonationRefused" }))).toBe(
      "forbidden"
    );
    expect(modelErrorKey(Option.none())).toBe("generic");
  });
});

describe("Shotstack's sandbox", () => {
  it("starts at production, and offers the sandbox beside it", () => {
    const fresh = draftOf(null, "shotstack");

    expect(fresh.baseUrl).toBe("https://api.shotstack.io/edit/v1");
    expect(sandboxAddressOf("shotstack")).toBe(
      "https://api.shotstack.io/edit/stage"
    );
    expect(sandboxAddressOf("anthropic")).toBeNull();
    expect(sandboxAddressOf("fal")).toBeNull();
  });

  it("sends the sandbox's address once chosen", () => {
    const sandbox = sandboxChosen(draftOf(null, "shotstack"), true);

    expect(isSandboxAddress("shotstack", sandbox.baseUrl)).toBeTruthy();
    expect(requestOf(sandbox)).toStrictEqual({
      address: "https://api.shotstack.io/edit/stage",
      key: null,
      provider: "shotstack",
    });
    expect(sandboxChosen(sandbox, false).baseUrl).toBe(
      "https://api.shotstack.io/edit/v1"
    );
  });
});
