import { describe, expect, it } from "vitest";

import { createClient, createConfig } from "../src/generated/client/index.ts";
import { createPeal, defaultBaseUrl } from "../src/index.ts";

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

const only = (requests: readonly Request[]): Request => {
  expect(requests).toHaveLength(1);
  const [request] = requests;

  if (request === undefined) {
    throw new Error("no request was sent");
  }

  return request;
};

describe("createPeal", () => {
  it("sends the API key as a bearer token, to Peal Cloud by default", async () => {
    const { fetch, requests } = recording();

    await createPeal({ apiKey: "peal_synthetic_key", fetch }).workspace.get();

    const request = only(requests);
    expect(request.headers.get("authorization")).toBe(
      "Bearer peal_synthetic_key"
    );
    expect(request.url).toBe(`${defaultBaseUrl}/api/v1/workspace`);
  });

  it("sends requests to the base URL it is given", async () => {
    const { fetch, requests } = recording();

    await createPeal({
      apiKey: "peal_synthetic_key",
      baseUrl: "http://localhost:8787",
      fetch,
    }).workspace.get();

    expect(only(requests).url).toBe("http://localhost:8787/api/v1/workspace");
  });

  it("names the workspace only when it is given one", async () => {
    const named = recording();
    const unnamed = recording();

    await createPeal({
      apiKey: "peal_synthetic_key",
      fetch: named.fetch,
      workspace: "synthetic-workspace",
    }).workspace.get();
    await createPeal({
      apiKey: "peal_synthetic_key",
      fetch: unnamed.fetch,
    }).workspace.get();

    expect(only(named.requests).headers.get("peal-workspace")).toBe(
      "synthetic-workspace"
    );
    expect(only(unnamed.requests).headers.has("peal-workspace")).toBe(false);
  });

  it("sends a JSON body as JSON, with the caller's headers beside it", async () => {
    const { fetch, requests } = recording();

    await createPeal({
      apiKey: "peal_synthetic_key",
      fetch,
      workspace: "synthetic-workspace",
    }).tags.create({
      body: { colour: "teal", name: "synthetic" },
      headers: { "idempotency-key": "synthetic-key-1" },
    });

    const request = only(requests);
    expect(request.method).toBe("POST");
    expect(request.headers.get("content-type")).toBe("application/json");
    expect(request.headers.get("idempotency-key")).toBe("synthetic-key-1");
    expect(request.headers.get("peal-workspace")).toBe("synthetic-workspace");
    expect(await request.json()).toStrictEqual({
      colour: "teal",
      name: "synthetic",
    });
  });

  it("sends a call through the client the call names, when it names one", async () => {
    const own = recording();
    const other = recording();

    await createPeal({
      apiKey: "peal_synthetic_key",
      fetch: own.fetch,
    }).workspace.get({
      client: createClient(
        createConfig({ baseUrl: "http://localhost:9999", fetch: other.fetch })
      ),
    });

    expect(own.requests).toHaveLength(0);
    expect(only(other.requests).url).toBe(
      "http://localhost:9999/api/v1/workspace"
    );
  });
});
