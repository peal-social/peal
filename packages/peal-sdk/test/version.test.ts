import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { apiVersion, createPeal, sdkVersion } from "../src/index.ts";

// What every call says about the client: the API version it was generated
// for (`peal-version`) and the SDK's own version (`peal-sdk`).

const manifest: unknown = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf-8")
);

// A fetch that records each request it is sent and answers an empty object.
const recording = () => {
  const requests: Request[] = [];

  const impl = async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init));

    return await Promise.resolve(Response.json({}));
  };

  // Bun's `typeof fetch` adds `preconnect`: the global one is attached.
  const fetch: typeof globalThis.fetch = Object.assign(impl, {
    preconnect: globalThis.fetch.preconnect,
  });

  return { fetch, requests };
};

describe("the versions a call sends", () => {
  it("names the SDK by the version package.json holds", () => {
    expect(manifest).toMatchObject({ version: sdkVersion });
  });

  it("sends peal-version and peal-sdk with every call, beside the JSON content type", async () => {
    const { fetch, requests } = recording();
    const peal = createPeal({ apiKey: "peal_synthetic_key", fetch });

    await peal.workspace.get();
    await peal.tags.create({ body: { colour: "teal", name: "synthetic" } });

    expect(
      requests.map((request) => [
        request.headers.get("peal-version"),
        request.headers.get("peal-sdk"),
      ])
    ).toStrictEqual([
      [apiVersion, `typescript/${sdkVersion}`],
      [apiVersion, `typescript/${sdkVersion}`],
    ]);
    expect(requests[1]?.headers.get("content-type")).toBe("application/json");
  });

  it("lets the client's headers replace them, and a call's own headers replace both", async () => {
    const { fetch, requests } = recording();

    const peal = createPeal({
      apiKey: "peal_synthetic_key",
      fetch,
      headers: { "peal-sdk": "synthetic-wrapper/1.0" },
    });

    await peal.workspace.get();
    await peal.workspace.get({ headers: { "peal-version": "2026-01-01" } });

    expect(
      requests.map((request) => [
        request.headers.get("peal-version"),
        request.headers.get("peal-sdk"),
      ])
    ).toStrictEqual([
      [apiVersion, "synthetic-wrapper/1.0"],
      ["2026-01-01", "synthetic-wrapper/1.0"],
    ]);
  });
});
