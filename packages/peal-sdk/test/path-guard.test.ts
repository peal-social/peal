import { describe, expect, it } from "vitest";

import { createPeal } from "../src/index.ts";

// A path value that is empty, `.` or `..` would send the call to another
// endpoint: the URL drops an empty segment, and `new Request` resolves dot
// segments before the server sees them. The client refuses it before
// anything is sent.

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

const refused = ["", ".", "..", "%2e", "%2E%2e", ".%2E", "%2e."];

describe("a path value", () => {
  it("is refused when empty, . or .. however it is spelt, and nothing is sent", async () => {
    const { fetch, requests } = recording();
    const peal = createPeal({ apiKey: "peal_synthetic_key", fetch });

    const results = await Promise.all(
      refused.map(
        async (mediaId) => await peal.media.get({ path: { mediaId } })
      )
    );

    for (const { error, request } of results) {
      expect(error).toBeInstanceOf(TypeError);
      expect(error?.message).toContain("mediaId");
      expect(request).toBeUndefined();
    }

    expect(requests).toHaveLength(0);
  });

  it("is refused on a DELETE too, and the call rejects with throwOnError", async () => {
    const { fetch, requests } = recording();
    const peal = createPeal({ apiKey: "peal_synthetic_key", fetch });

    const { error } = await peal.tags.remove({ path: { tagId: "." } });

    expect(error).toBeInstanceOf(TypeError);
    expect(error?.message).toContain("tagId");

    await expect(
      peal.tags.remove({ path: { tagId: "" }, throwOnError: true })
    ).rejects.toThrow("tagId");
    expect(requests).toHaveLength(0);
  });

  it("is refused when it is not text or a number, as plain JavaScript can pass", async () => {
    const { fetch, requests } = recording();
    const peal = createPeal({ apiKey: "peal_synthetic_key", fetch });

    const untyped: readonly unknown[] = [
      [".."],
      ["."],
      [""],
      [],
      null,
      undefined,
    ];

    const results = await Promise.all(
      untyped.map(
        async (tagId) =>
          // @ts-expect-error a path value is text; plain JavaScript can pass anything.
          await peal.tags.remove({ path: { tagId } })
      )
    );

    for (const { error } of results) {
      expect(error).toBeInstanceOf(TypeError);
      expect(error?.message).toContain("tagId");
    }

    expect(requests).toHaveLength(0);
  });

  it("is sent when it only holds dots among other text", async () => {
    const { fetch, requests } = recording();
    const peal = createPeal({ apiKey: "peal_synthetic_key", fetch });

    await Promise.all(
      ["...", "a.b", ".a", "media_synthetic"].map(
        async (mediaId) => await peal.media.get({ path: { mediaId } })
      )
    );

    const paths = requests.map((request) => new URL(request.url).pathname);

    expect(paths).toHaveLength(4);
    expect(paths).toEqual(
      expect.arrayContaining([
        "/api/v1/media/...",
        "/api/v1/media/a.b",
        "/api/v1/media/.a",
        "/api/v1/media/media_synthetic",
      ])
    );
  });
});
