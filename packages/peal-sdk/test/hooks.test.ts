import { describe, expect, it, vi } from "vitest";

import { createClient, createConfig } from "../src/generated/client/index.ts";
import { createPeal, PealApiError } from "../src/index.ts";
import type { PealDebugEntry, PealOptions } from "../src/index.ts";

// The hooks `createPeal` takes, which run once per call whatever its
// retries, and `debug`, which reports every attempt. Waits come from
// `retry-after: 0`, so nothing sleeps.

const apiKey = "peal_synthetic_hook_key";

/** One scripted answer: a response, or a rejection. */
type Step = (() => Response) | Error;

// A fetch that answers each attempt with the next step of a script (the
// last one again once the script runs out) and records what it is sent.
const scripted = (...steps: readonly Step[]) => {
  const sent: Request[] = [];

  const impl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    sent.push(request);
    const step = steps[sent.length - 1] ?? steps.at(-1);

    if (step instanceof Error) {
      throw step;
    }

    return await Promise.resolve(
      step === undefined ? Response.json({}) : step()
    );
  };

  // Bun's `typeof fetch` adds `preconnect`: the global one is attached.
  const fetch: typeof globalThis.fetch = Object.assign(impl, {
    preconnect: globalThis.fetch.preconnect,
  });

  return { fetch, sent };
};

const unavailable = () =>
  Response.json(
    {
      _tag: "ServiceUnavailable",
      code: "service_unavailable",
      message: "Busy.",
    },
    {
      headers: { "retry-after": "0", "x-request-id": "req_first" },
      status: 503,
    }
  );

const ok = () =>
  Response.json(
    { id: "synthetic" },
    { headers: { "x-request-id": "req_second" } }
  );

const notFound = () =>
  Response.json(
    {
      _tag: "PostNotFound",
      code: "post_not_found",
      message: "No post.",
      requestId: "req_synthetic",
    },
    { status: 404 }
  );

const post = { content: { parts: [{ text: "synthetic" }] }, targets: [] };

const pealWith = (
  steps: readonly Step[],
  hooks: Omit<PealOptions, "fetch">
) => {
  const script = scripted(...steps);

  return {
    peal: createPeal({ apiKey, fetch: script.fetch, ...hooks }),
    sent: script.sent,
  };
};

describe("onRequest", () => {
  it("runs once, sees the POST's key, and a header it sets goes with every attempt", async () => {
    const seen: (string | null)[] = [];

    const { peal, sent } = pealWith([unavailable, ok], {
      onRequest: (request) => {
        seen.push(request.headers.get("idempotency-key"));
        request.headers.set("x-synthetic-trace", "trace-1");
      },
    });

    await peal.posts.create({ body: post, meta: { idempotent: true } });

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(sent[0]?.headers.get("idempotency-key"));
    expect(seen[0]).toMatch(/^[\da-f-]{36}$/u);
    expect(
      sent.map((request) => request.headers.get("x-synthetic-trace"))
    ).toStrictEqual(["trace-1", "trace-1"]);
  });

  it("fails the call with its own error when it throws, and nothing is sent", async () => {
    const refused = new Error("Synthetic refusal.");

    const { peal, sent } = pealWith([ok], {
      onRequest: () => {
        throw refused;
      },
    });

    const { error } = await peal.workspace.get();

    expect(error).toBe(refused);
    expect(sent).toHaveLength(0);
  });
});

describe("onResponse", () => {
  it("runs once, with the answer that came after the retries", async () => {
    const statuses: number[] = [];

    const { peal, sent } = pealWith([unavailable, ok], {
      onResponse: (response) => {
        statuses.push(response.status);
      },
    });

    const { data } = await peal.workspace.get();

    expect(data).toStrictEqual({ id: "synthetic" });
    expect(sent).toHaveLength(2);
    expect(statuses).toStrictEqual([200]);
  });

  it("leaves the call intact when it reads a clone of the answer", async () => {
    const bodies: unknown[] = [];

    const { peal } = pealWith([ok], {
      onResponse: async (response) => {
        bodies.push(await response.clone().json());
      },
    });

    const { data } = await peal.workspace.get();

    expect(bodies).toStrictEqual([{ id: "synthetic" }]);
    expect(data).toStrictEqual({ id: "synthetic" });
  });

  it("does not run when no answer came", async () => {
    const onResponse = vi.fn();

    const { peal } = pealWith([new TypeError("fetch failed")], {
      maxRetries: 0,
      onResponse,
    });

    await peal.workspace.get();

    expect(onResponse).not.toHaveBeenCalled();
  });
});

describe("onError", () => {
  it("runs once, with the same error the call gives back", async () => {
    const errors: Error[] = [];
    const requests: (Request | undefined)[] = [];

    const { peal } = pealWith([notFound], {
      onError: (error, request) => {
        errors.push(error);
        requests.push(request);
      },
    });

    const result = await peal.posts.get({ path: { postId: "p_1" } });

    expect(result.error).toBeInstanceOf(PealApiError);
    expect(errors).toStrictEqual([result.error]);
    expect(errors[0]).toBe(result.error);
    expect(requests).toStrictEqual([result.request]);
  });

  it("does not run for a call that succeeds after a retry", async () => {
    const onError = vi.fn();
    const { peal } = pealWith([unavailable, ok], { onError });

    await peal.workspace.get();

    expect(onError).not.toHaveBeenCalled();
  });

  it("gets no request when the call failed before one was built", async () => {
    const requests: (Request | undefined)[] = [new Request("http://x.test")];

    const { peal } = pealWith([ok], {
      apiKey: "",
      onError: (_error, request) => {
        requests[0] = request;
      },
    });

    await peal.workspace.get();

    expect(requests).toStrictEqual([undefined]);
  });

  it("makes the call reject when it throws, even without throwOnError", async () => {
    const thrown = new Error("Synthetic hook failure.");

    const { peal } = pealWith([notFound], {
      onError: () => {
        throw thrown;
      },
    });

    await expect(peal.posts.get({ path: { postId: "p_1" } })).rejects.toBe(
      thrown
    );
  });
});

describe("debug", () => {
  it("reports every attempt, without the query string, a header or a body", async () => {
    const entries: PealDebugEntry[] = [];

    const { peal } = pealWith([unavailable, ok], {
      debug: (entry) => {
        entries.push(entry);
      },
    });

    await peal.posts.list({
      query: { cursor: "synthetic_secret_cursor", status: "draft" },
    });

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      attempt: 1,
      method: "GET",
      path: "/api/v1/posts",
      requestId: "req_first",
      retryInMs: 0,
      status: 503,
    });
    expect(entries[1]).toMatchObject({
      attempt: 2,
      path: "/api/v1/posts",
      requestId: "req_second",
      status: 200,
    });
    expect(entries[1]?.retryInMs).toBeUndefined();

    for (const entry of entries) {
      expect(entry.durationMs).toBeGreaterThanOrEqual(0);
    }

    const written = JSON.stringify(entries);

    expect(written).not.toContain("synthetic_secret_cursor");
    expect(written).not.toContain(apiKey);
  });

  it("names the failure of an attempt that got no answer", async () => {
    const entries: PealDebugEntry[] = [];

    const { peal } = pealWith([new TypeError("fetch failed")], {
      debug: (entry) => {
        entries.push(entry);
      },
      maxRetries: 0,
    });

    await peal.workspace.get();

    expect(entries).toHaveLength(1);
    expect(entries[0]?.error).toBe("TypeError");
    expect(entries[0]?.status).toBeUndefined();
  });

  it("writes one console.debug line per attempt when it is true, and nothing when it is left out", async () => {
    const spy = vi.spyOn(console, "debug").mockImplementation(() => {
      // Kept out of the test's output.
    });

    try {
      await pealWith([unavailable, ok], { debug: true }).peal.workspace.get();
      expect(spy).toHaveBeenCalledTimes(2);

      await pealWith([unavailable, ok], {}).peal.workspace.get();
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("a call that brings its own fetch or client", () => {
  it("still runs the hooks with its own fetch, but is neither retried nor reported", async () => {
    const hooked: string[] = [];
    const entries: PealDebugEntry[] = [];
    const own = scripted(unavailable, ok);

    const { peal, sent } = pealWith([ok], {
      debug: (entry) => {
        entries.push(entry);
      },
      onRequest: (request) => {
        hooked.push(request.method);
      },
    });

    const { response } = await peal.workspace.get({ fetch: own.fetch });

    expect(response?.status).toBe(503);
    expect(own.sent).toHaveLength(1);
    expect(sent).toHaveLength(0);
    expect(hooked).toStrictEqual(["GET"]);
    expect(entries).toHaveLength(0);
  });

  it("skips the hooks with its own client", async () => {
    const hooked: string[] = [];
    const own = scripted(ok);

    const { peal } = pealWith([ok], {
      onRequest: (request) => {
        hooked.push(request.method);
      },
    });

    await peal.workspace.get({
      client: createClient(
        createConfig({ baseUrl: "http://localhost:9999", fetch: own.fetch })
      ),
    });

    expect(own.sent).toHaveLength(1);
    expect(hooked).toHaveLength(0);
  });
});
