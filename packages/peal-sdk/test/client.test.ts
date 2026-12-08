import { describe, expect, it } from "vitest";

import { createClient, createConfig } from "../src/generated/client/index.ts";
import { createPeal, defaultBaseUrl } from "../src/index.ts";

// A fetch that records each request it is sent and answers an empty
// object, or what `answer` gives.
const recording = (answer = () => Response.json({})) => {
  const requests: Request[] = [];

  const impl = async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init));

    return await Promise.resolve(answer());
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

  it("adds a fresh idempotency key to every POST, PUT and PATCH sent without one", async () => {
    const { fetch, requests } = recording();
    const peal = createPeal({ apiKey: "peal_synthetic_key", fetch });
    const tag = { colour: "teal", name: "synthetic" } as const;

    const describing = {
      body: { altText: "A synthetic image" },
      path: { mediaId: "media_synthetic" },
    };

    await peal.tags.create({ body: tag });
    await peal.tags.create({ body: tag });
    await peal.tags.replace({ body: tag, path: { tagId: "tag_synthetic" } });
    await peal.tags.replace({ body: tag, path: { tagId: "tag_synthetic" } });
    await peal.media.describe(describing);
    await peal.media.describe(describing);

    expect(requests.map(({ method }) => method)).toStrictEqual([
      "POST",
      "POST",
      "PUT",
      "PUT",
      "PATCH",
      "PATCH",
    ]);

    const keys = requests.map((request) =>
      request.headers.get("idempotency-key")
    );

    for (const key of keys) {
      expect(key).toMatch(
        /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u
      );
    }

    expect(new Set(keys).size).toBe(keys.length);
  });

  it("adds no key to a DELETE or GET", async () => {
    const { fetch, requests } = recording();
    const peal = createPeal({ apiKey: "peal_synthetic_key", fetch });

    await peal.tags.remove({ path: { tagId: "tag_synthetic" } });
    await peal.workspace.get();

    expect(requests.map(({ method }) => method)).toStrictEqual([
      "DELETE",
      "GET",
    ]);
    expect(
      requests.map((request) => request.headers.has("idempotency-key"))
    ).toStrictEqual([false, false]);
  });

  it("keeps the caller's key as it is, whatever its case", async () => {
    const { fetch, requests } = recording();

    await createPeal({ apiKey: "peal_synthetic_key", fetch }).tags.create({
      body: { colour: "teal", name: "synthetic" },
      headers: { "Idempotency-Key": "abc" },
    });

    const request = only(requests);
    expect(request.headers.get("idempotency-key")).toBe("abc");
    expect(
      [...request.headers.keys()].filter((name) => name === "idempotency-key")
    ).toHaveLength(1);
  });

  it("draws a key where the caller's is empty or blank, which the server would refuse", async () => {
    const { fetch, requests } = recording();
    const peal = createPeal({ apiKey: "peal_synthetic_key", fetch });

    await Promise.all(
      ["", "   "].map(
        async (key) =>
          await peal.tags.create({
            body: { colour: "teal", name: "synthetic" },
            headers: { "Idempotency-Key": key },
          })
      )
    );

    expect(requests).toHaveLength(2);

    for (const request of requests) {
      expect(request.headers.get("idempotency-key")).toMatch(
        /^[0-9a-f-]{36}$/u
      );
    }
  });

  it("still adds a key where crypto.randomUUID is missing, as on a page served over plain http", async () => {
    const { fetch, requests } = recording();

    // An own property hides the runtime's method until it is deleted.
    Object.defineProperty(crypto, "randomUUID", {
      configurable: true,
      value: undefined,
    });

    try {
      await createPeal({ apiKey: "peal_synthetic_key", fetch }).tags.create({
        body: { colour: "teal", name: "synthetic" },
      });
    } finally {
      Reflect.deleteProperty(crypto, "randomUUID");
    }

    expect(crypto.randomUUID()).not.toBe(crypto.randomUUID());

    expect(only(requests).headers.get("idempotency-key")).toMatch(
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u
    );
  });

  it("drops per-call headers given as a Headers instance on a call with a body: pass a plain object", async () => {
    const { fetch, requests } = recording();

    await createPeal({ apiKey: "peal_synthetic_key", fetch }).tags.create({
      body: { colour: "teal", name: "synthetic" },
      headers: new Headers({ "Idempotency-Key": "mine" }),
    });

    // The generated method spreads the headers, which keeps nothing of a
    // Headers instance: the request goes out under a key of the client's.
    expect(only(requests).headers.get("idempotency-key")).not.toBe("mine");
  });

  it("sends the headers it is given with every call", async () => {
    const { fetch, requests } = recording();

    await createPeal({
      apiKey: "peal_synthetic_key",
      fetch,
      headers: { "user-agent": "synthetic-agent/1.0" },
      workspace: "ws_synthetic",
    }).workspace.get();

    const request = only(requests);
    expect(request.headers.get("user-agent")).toBe("synthetic-agent/1.0");
    expect(request.headers.get("peal-workspace")).toBe("ws_synthetic");
  });

  it("adds no key to a read, nor to a bulk import, whose importKey is its key", async () => {
    const { fetch, requests } = recording();
    const peal = createPeal({ apiKey: "peal_synthetic_key", fetch });

    await peal.workspace.get();
    await peal.posts.bulkImport({
      body: { csv: "text\nsynthetic", importKey: "synthetic-import" },
    });

    expect(requests.map(({ method }) => method)).toStrictEqual(["GET", "POST"]);
    expect(
      requests.map((request) => request.headers.has("idempotency-key"))
    ).toStrictEqual([false, false]);
  });

  it("sends a call through the client the call names, when it names one, without retrying it", async () => {
    const own = recording();
    const other = recording(() => new Response(null, { status: 503 }));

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
