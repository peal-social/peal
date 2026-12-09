import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createPeal, PealApiError } from "../src/index.ts";

// Where the client's key comes from: `apiKey`, else `PEAL_API_KEY`. With
// neither, `createPeal` still returns a client and each call fails before
// anything is sent. Every test that changes the environment is in this
// file, and the saved value is put back after each one.

const variable = "PEAL_API_KEY";

let saved: string | undefined;

beforeEach(() => {
  saved = process.env[variable];
  Reflect.deleteProperty(process.env, variable);
});

afterEach(() => {
  if (saved === undefined) {
    Reflect.deleteProperty(process.env, variable);
  } else {
    process.env[variable] = saved;
  }
});

// A fetch that records each request and answers from a script (the last
// answer again once the script runs out).
const recording = (...answers: readonly (() => Response)[]) => {
  const requests: Request[] = [];

  const impl = async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init));
    const next = answers[requests.length - 1] ?? answers.at(-1);

    return await Promise.resolve(
      next === undefined ? Response.json({}) : next()
    );
  };

  // Bun's `typeof fetch` adds `preconnect`: the global one is attached.
  const fetch: typeof globalThis.fetch = Object.assign(impl, {
    preconnect: globalThis.fetch.preconnect,
  });

  return { fetch, requests };
};

const authorizationOf = (requests: readonly Request[]) =>
  requests.map((request) => request.headers.get("authorization"));

describe("the API key", () => {
  it("is the apiKey given, and the environment is not read", async () => {
    process.env[variable] = "peal_synthetic_env";
    const { fetch, requests } = recording();

    await createPeal({ apiKey: "peal_synthetic_given", fetch }).workspace.get();

    expect(authorizationOf(requests)).toStrictEqual([
      "Bearer peal_synthetic_given",
    ]);
  });

  it("is read from PEAL_API_KEY when apiKey is left out", async () => {
    process.env[variable] = "peal_synthetic_env";
    const { fetch, requests } = recording();

    await createPeal({ fetch }).workspace.get();

    expect(authorizationOf(requests)).toStrictEqual([
      "Bearer peal_synthetic_env",
    ]);
  });

  it("is read when the client is created, not at each call", async () => {
    process.env[variable] = "peal_synthetic_first";
    const { fetch, requests } = recording();
    const peal = createPeal({ fetch });
    process.env[variable] = "peal_synthetic_second";

    await peal.workspace.get();

    expect(authorizationOf(requests)).toStrictEqual([
      "Bearer peal_synthetic_first",
    ]);
  });

  it("is missing without apiKey or PEAL_API_KEY: the client is made, and each call fails before sending", async () => {
    const { fetch, requests } = recording();
    const peal = createPeal({ fetch });

    const { error, request } = await peal.workspace.get();

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(PealApiError);
    expect(error?.message).toContain(variable);
    expect(request).toBeUndefined();
    expect(requests).toHaveLength(0);

    await expect(peal.workspace.get({ throwOnError: true })).rejects.toThrow(
      variable
    );
    expect(requests).toHaveLength(0);
  });

  it("is missing when PEAL_API_KEY is empty", async () => {
    process.env[variable] = "";
    const { fetch, requests } = recording();

    const { error } = await createPeal({ fetch }).workspace.get();

    expect(error?.message).toContain(variable);
    expect(requests).toHaveLength(0);
  });

  it("is missing when apiKey is empty, which does not fall back to PEAL_API_KEY", async () => {
    process.env[variable] = "peal_synthetic_env";
    const { fetch, requests } = recording();

    const { error } = await createPeal({ apiKey: "", fetch }).workspace.get();

    expect(error).toBeInstanceOf(Error);
    expect(error?.message).not.toContain("peal_synthetic_env");
    expect(requests).toHaveLength(0);
  });

  it("can come from a function, called once per call and not again for its retries", async () => {
    const { fetch, requests } = recording(
      () =>
        new Response(null, { headers: { "retry-after": "0" }, status: 503 }),
      () => Response.json({}),
      () => Response.json({})
    );

    const keys = ["peal_synthetic_one", "peal_synthetic_two"];
    let calls = 0;

    const nextKey = async (): Promise<string> => {
      const key = keys[calls] ?? "";
      calls += 1;

      return await Promise.resolve(key);
    };

    const peal = createPeal({ apiKey: nextKey, fetch });

    await peal.workspace.get();
    await peal.workspace.get();

    expect(calls).toBe(2);
    expect(authorizationOf(requests)).toStrictEqual([
      "Bearer peal_synthetic_one",
      "Bearer peal_synthetic_one",
      "Bearer peal_synthetic_two",
    ]);
  });

  it("fails the call before sending when the function gives an empty key", async () => {
    const { fetch, requests } = recording();

    const { error, request } = await createPeal({
      apiKey: () => "",
      fetch,
    }).workspace.get();

    expect(error).toBeInstanceOf(Error);
    expect(request).toBeUndefined();
    expect(requests).toHaveLength(0);
  });

  it("fails the call before sending when the function gives no text", async () => {
    const { fetch, requests } = recording();

    const results = await Promise.all(
      [undefined, null, 0].map(
        async (given) =>
          await createPeal({
            // @ts-expect-error plain JavaScript can give a key that is not text.
            apiKey: () => given,
            fetch,
          }).posts.create({ body: { content: { parts: [] }, targets: [] } })
      )
    );

    for (const { error } of results) {
      expect(error).toBeInstanceOf(Error);
    }

    expect(requests).toHaveLength(0);
  });

  it("fails the call before sending when a call's own auth option is undefined", async () => {
    const { fetch, requests } = recording();

    const { error } = await createPeal({
      apiKey: "peal_synthetic_key",
      fetch,
    }).workspace.get({ auth: undefined });

    expect(error?.message).toContain("No API key");
    expect(requests).toHaveLength(0);
  });

  it("refuses a key holding a line break without repeating it", async () => {
    const { fetch, requests } = recording();
    const key = "peal_synthetic_first\npeal_synthetic_second";

    const results = await Promise.all([
      createPeal({ apiKey: key, fetch }).workspace.get(),
      createPeal({ apiKey: () => key, fetch }).workspace.get(),
    ]);

    for (const { error } of results) {
      expect(error).toBeInstanceOf(Error);
      expect(error?.message).not.toContain("peal_synthetic");
    }

    expect(requests).toHaveLength(0);
  });

  it("fails the call with the function's own error when it throws", async () => {
    const { fetch, requests } = recording();
    const refused = new Error("The synthetic token could not be refreshed.");

    const { error } = await createPeal({
      apiKey: () => {
        throw refused;
      },
      fetch,
    }).workspace.get();

    expect(error).toBe(refused);
    expect(requests).toHaveLength(0);
  });

  it("replaces an authorization header a call sets: another key needs another client", async () => {
    const { fetch, requests } = recording();

    await createPeal({ apiKey: "peal_synthetic_client", fetch }).workspace.get({
      headers: { authorization: "Bearer peal_synthetic_call" },
    });

    expect(authorizationOf(requests)).toStrictEqual([
      "Bearer peal_synthetic_client",
    ]);
  });
});
