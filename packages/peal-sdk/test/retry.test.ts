import { once } from "node:events";

import { describe, expect, it } from "vitest";

import { abortErrorOf, sleepWithSignal } from "../src/abortable.ts";
import {
  createPeal,
  PealApiError,
  PealConnectionError,
  PealTimeoutError,
} from "../src/index.ts";
import type { Peal } from "../src/index.ts";
import {
  backoffMs,
  isReplaySafeCall,
  recordSettings,
  retryAfterMs,
  retryingFetch,
} from "../src/retry.ts";
import type { Peal as PublishedPeal } from "../types/index.d.ts";

// What the client sends again by itself, and how long it gives each
// attempt. Waits are recorded, not slept, or come from `retry-after: 0`.

/** One scripted answer: a response, a rejection, or no answer until aborted. */
type Step = Response | Error | "dropped-body" | "endless-body" | "hang";

// A fetch that answers each attempt with the next step of a script (the
// last one again once the script runs out) and records what it is sent.
const scripted = (...steps: readonly Step[]) => {
  const sent: Request[] = [];

  const impl = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const request = new Request(input, init);
    sent.push(request);

    const step = steps[sent.length - 1] ?? steps.at(-1) ?? "hang";

    if (step === "hang") {
      await once(request.signal, "abort");

      throw abortErrorOf(request.signal);
    }

    if (step === "endless-body") {
      // A body that never ends, cut by the request's signal as fetch does.
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          request.signal.addEventListener("abort", () => {
            controller.error(abortErrorOf(request.signal));
          });
        },
      });

      return new Response(body, {
        headers: { "content-type": "application/json" },
      });
    }

    if (step === "dropped-body") {
      // Headers, then a connection that drops while the body is read.
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new TypeError("terminated"));
        },
      });

      return new Response(body, {
        headers: { "content-type": "application/json" },
        status: 201,
      });
    }

    if (step instanceof Error) {
      throw step;
    }

    // The client reads each answer's body, so the last step, which may be
    // answered again, is answered as a copy.
    return step === steps.at(-1) ? step.clone() : step;
  };

  // Bun's `typeof fetch` adds `preconnect`: the global one is attached.
  const fetch: typeof globalThis.fetch = Object.assign(impl, {
    preconnect: globalThis.fetch.preconnect,
  });

  return { fetch, sent };
};

/** An answer with this status and, when given, this `retry-after`. */
const answer = (status: number, retryAfter?: string): Response =>
  Response.json(
    { _tag: "Synthetic", code: "synthetic", message: "Synthetic answer." },
    {
      headers: retryAfter === undefined ? {} : { "retry-after": retryAfter },
      status,
    }
  );

const ok = (): Response => Response.json({ id: "synthetic" });

/** What a refused request answers while the same one still runs under its key. */
const keyInUse = (retryAfter = "2"): Response =>
  Response.json(
    {
      _tag: "IdempotencyKeyInUse",
      code: "idempotency_key_in_use",
      message: "Synthetic answer.",
      retryAfterSeconds: Number(retryAfter),
    },
    { headers: { "retry-after": retryAfter }, status: 409 }
  );

/** What a fetch that must fail rejects with. */
const rejectionOf = async (pending: Promise<Response>): Promise<Error> => {
  try {
    await pending;
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
  }

  throw new TypeError("expected the fetch to reject with an Error");
};

/** `retryingFetch` over a script, with recorded waits and no randomness. */
const direct = (
  steps: readonly Step[],
  limits?: { readonly maxRetries: number; readonly timeoutMs: number }
) => {
  const defaults = limits ?? { maxRetries: 2, timeoutMs: 60_000 };
  const script = scripted(...steps);
  const waits: number[] = [];

  const sleep = async (ms: number, signal: AbortSignal): Promise<void> => {
    waits.push(ms);
    await sleepWithSignal(0, signal);
  };

  const fetch = retryingFetch({
    defaults,
    fetch: script.fetch,
    now: () => Date.parse("2026-12-08T10:00:00Z"),
    random: () => 0,
    sleep,
  });

  return { fetch, sent: script.sent, waits };
};

const url = "http://localhost:8787/api/v1/posts";

const pealOver = (steps: readonly Step[]) => {
  const script = scripted(...steps);

  return {
    peal: createPeal({
      apiKey: "peal_synthetic_key",
      baseUrl: "http://localhost:8787",
      fetch: script.fetch,
    }),
    sent: script.sent,
  };
};

const post = { content: { parts: [{ text: "synthetic" }] }, targets: [] };

/** The keys and the bodies the attempts sent. */
const keysAndBodies = async (sent: readonly Request[]) => {
  const keys = new Set(
    sent.map((request) => request.headers.get("idempotency-key"))
  );

  const bodies = await Promise.all(
    sent.map(async (request) => await request.text())
  );

  return { bodies: new Set(bodies), keys };
};

const postWith = (headers: Record<string, string>) =>
  new Request(url, { body: "{}", headers, method: "POST" });

describe("isReplaySafeCall", () => {
  it("counts an empty idempotency-key as none: a POST carrying one is not sent again", () => {
    expect(
      isReplaySafeCall(postWith({ "idempotency-key": "" }), "/api/v1/posts")
    ).toBe(false);
    expect(isReplaySafeCall(postWith({}), "/api/v1/posts")).toBe(false);
    expect(
      isReplaySafeCall(postWith({ "idempotency-key": "k" }), "/api/v1/posts")
    ).toBe(true);
  });
});

describe("backoffMs", () => {
  it("doubles from 500 ms, stops at 8 s, and takes off up to a quarter at random", () => {
    expect(backoffMs(1, 0)).toBe(500);
    expect(backoffMs(2, 0)).toBe(1000);
    expect(backoffMs(10, 0)).toBe(8000);
    expect(backoffMs(1, 1)).toBe(375);
  });
});

describe("retryAfterMs", () => {
  const now = Date.parse("2026-12-08T10:00:00Z");

  it("reads whole seconds and an HTTP date", () => {
    expect(retryAfterMs("7", now)).toBe(7000);
    expect(retryAfterMs("Tue, 08 Dec 2026 10:00:05 GMT", now)).toBe(5000);
    expect(retryAfterMs("Tue, 08 Dec 2026 09:00:00 GMT", now)).toBe(0);
  });

  it("gives nothing for a missing or unreadable header", () => {
    expect(retryAfterMs(null, now)).toBeUndefined();
    expect(retryAfterMs("soon", now)).toBeUndefined();
    expect(retryAfterMs("1.5", now)).toBeUndefined();
  });
});

describe("retryingFetch", () => {
  it("sends a GET again after 500s, backing off, and returns the answer that came", async () => {
    const { fetch, sent, waits } = direct([answer(500), answer(500), ok()]);

    const response = await fetch(new Request(url));

    expect(response.status).toBe(200);
    expect(sent).toHaveLength(3);
    expect(waits).toStrictEqual([500, 1000]);
  });

  it("stops after maxRetries and returns the last answer", async () => {
    const { fetch, sent } = direct([answer(503)], {
      maxRetries: 1,
      timeoutMs: 60_000,
    });

    const response = await fetch(new Request(url));

    expect(response.status).toBe(503);
    expect(sent).toHaveLength(2);
  });

  it("sends a PUT without a key once after a 502", async () => {
    const { fetch, sent } = direct([answer(502), ok()]);

    const response = await fetch(
      new Request(url, { body: "{}", method: "PUT" })
    );

    expect(response.status).toBe(502);
    expect(sent).toHaveLength(1);
  });

  it("sends a POST or a PATCH without a key once on a 408 or a 5xx", async () => {
    const cases = [408, 500, 502, 503, 504].flatMap((status) =>
      ["POST", "PATCH"].map((method) => ({ method, status }))
    );

    await Promise.all(
      cases.map(async ({ method, status }) => {
        const { fetch, sent } = direct([answer(status), ok()]);

        const response = await fetch(new Request(url, { body: "{}", method }));

        expect(response.status).toBe(status);
        expect(sent).toHaveLength(1);
      })
    );
  });

  it("waits out a 429's Retry-After, whatever the method", async () => {
    const { fetch, sent, waits } = direct([answer(429, "7"), ok()]);

    const response = await fetch(
      new Request(url, { body: "{}", method: "PATCH" })
    );

    expect(response.status).toBe(200);
    expect(sent).toHaveLength(2);
    expect(waits).toStrictEqual([7000]);
  });

  it("reads a 429's Retry-After given as a date", async () => {
    const { fetch, waits } = direct([
      answer(429, "Tue, 08 Dec 2026 10:00:05 GMT"),
      ok(),
    ]);

    await fetch(new Request(url));

    expect(waits).toStrictEqual([5000]);
  });

  it("returns at once a 429 with no Retry-After, or one past a minute", async () => {
    await Promise.all(
      [undefined, "120", "soon"].map(async (retryAfter) => {
        const { fetch, sent } = direct([answer(429, retryAfter), ok()]);

        const response = await fetch(new Request(url));

        expect(response.status).toBe(429);
        expect(sent).toHaveLength(1);
      })
    );
  });

  it("returns at once a 5xx whose Retry-After is past a minute", async () => {
    const { fetch, sent } = direct([answer(503, "120"), ok()]);

    await fetch(new Request(url));

    expect(sent).toHaveLength(1);
  });

  it("returns a 409 at once", async () => {
    const { fetch, sent } = direct([answer(409), ok()]);

    await fetch(new Request(url));

    expect(sent).toHaveLength(1);
  });

  it("frees the body of an answer it sends again after", async () => {
    let cancelled = false;

    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });

    const { fetch, sent } = direct([new Response(body, { status: 503 }), ok()]);

    await fetch(new Request(url));

    expect(cancelled).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it("gives a GET whose connection keeps failing a PealConnectionError, after every attempt", async () => {
    const dropped = new TypeError("fetch failed");
    const { fetch, sent } = direct([dropped]);

    const failure = await rejectionOf(fetch(new Request(url)));

    expect(failure).toBeInstanceOf(PealConnectionError);
    expect(failure.cause).toBe(dropped);
    expect(sent).toHaveLength(3);
  });

  it("sends a POST without a key whose connection failed once", async () => {
    const { fetch, sent } = direct([new TypeError("fetch failed"), ok()]);

    const failure = await rejectionOf(
      fetch(new Request(url, { body: "{}", method: "POST" }))
    );

    expect(failure).toBeInstanceOf(PealConnectionError);
    expect(sent).toHaveLength(1);
  });

  it("times out a GET's attempts and sends it again", async () => {
    const { fetch, sent } = direct(["hang"], { maxRetries: 1, timeoutMs: 20 });

    const failure = await rejectionOf(fetch(new Request(url)));

    expect(failure).toBeInstanceOf(PealTimeoutError);
    expect(failure instanceof PealTimeoutError && failure.timeoutMs).toBe(20);
    expect(sent).toHaveLength(2);
  });

  it("times out a POST without a key once", async () => {
    const { fetch, sent } = direct(["hang"], { maxRetries: 2, timeoutMs: 20 });

    const failure = await rejectionOf(
      fetch(new Request(url, { body: "{}", method: "POST" }))
    );

    expect(failure).toBeInstanceOf(PealTimeoutError);
    expect(sent).toHaveLength(1);
  });

  it("gives back a caller's reason that is not an Error as an AbortError's cause, in an attempt and in a wait", async () => {
    const during = new AbortController();
    const inAttempt = direct(["hang"]);

    const pending = inAttempt.fetch(
      new Request(url, { signal: during.signal })
    );

    during.abort("synthetic-stop");
    const fromAttempt = await rejectionOf(pending);

    const between = new AbortController();
    const script = scripted(answer(503), ok());

    const fetch = retryingFetch({
      defaults: { maxRetries: 2, timeoutMs: 60_000 },
      fetch: script.fetch,
      sleep: async (ms, signal) => {
        between.abort("synthetic-stop");
        await sleepWithSignal(ms, signal);
      },
    });

    const fromWait = await rejectionOf(
      fetch(new Request(url, { signal: between.signal }))
    );

    for (const failure of [fromAttempt, fromWait]) {
      expect(failure.name).toBe("AbortError");
      expect(failure.cause).toBe("synthetic-stop");
    }
  });

  it("gives back a caller's Error reason as it is, in an attempt", async () => {
    const controller = new AbortController();
    const reason = new Error("synthetic stop");
    const { fetch } = direct(["hang"]);

    const pending = fetch(new Request(url, { signal: controller.signal }));
    controller.abort(reason);

    expect(await rejectionOf(pending)).toBe(reason);
  });

  it("gives back the caller's abort as it is, after one attempt", async () => {
    const controller = new AbortController();
    const { fetch, sent } = direct(["hang"]);

    const pending = fetch(new Request(url, { signal: controller.signal }));
    controller.abort();
    const failure = await rejectionOf(pending);

    expect(failure.name).toBe("AbortError");
    expect(failure).not.toBeInstanceOf(PealConnectionError);
    expect(sent).toHaveLength(1);
  });

  it("stops waiting between attempts when the caller aborts", async () => {
    const controller = new AbortController();
    const reason = new Error("synthetic stop");
    const script = scripted(answer(503), ok());

    const fetch = retryingFetch({
      defaults: { maxRetries: 2, timeoutMs: 60_000 },
      fetch: script.fetch,
      sleep: async (ms, signal) => {
        controller.abort(reason);
        await sleepWithSignal(ms, signal);
      },
    });

    const failure = await rejectionOf(
      fetch(new Request(url, { signal: controller.signal }))
    );

    expect(failure).toBe(reason);
    expect(script.sent).toHaveLength(1);
  });

  it("waits out the Retry-After of a 409 saying the key is in use, for a call that may be sent again", async () => {
    const { fetch, sent, waits } = direct([keyInUse("2"), ok()]);
    const request = new Request(url, { method: "PUT" });

    recordSettings(request, {
      maxRetries: 2,
      replaySafe: true,
      timeoutMs: 60_000,
    });

    const response = await fetch(request);

    expect(response.status).toBe(200);
    expect(sent).toHaveLength(2);
    expect(waits).toStrictEqual([2000]);
  });

  it("returns at once a 409 of a key in use for a call that may not be sent again", async () => {
    const { fetch, sent } = direct([keyInUse("0"), ok()]);

    const response = await fetch(new Request(url, { method: "POST" }));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "idempotency_key_in_use",
    });
    expect(sent).toHaveLength(1);
  });

  it("leaves the request it is given unread", async () => {
    const { fetch } = direct([answer(500), ok()]);
    const request = new Request(url, { body: '{"a":1}', method: "DELETE" });

    await fetch(request);

    expect(request.bodyUsed).toBe(false);
    expect(await request.text()).toBe('{"a":1}');
  });
});

describe("createPeal's retries", () => {
  const tagging = {
    body: { tagIds: ["tag_synthetic"] },
    path: { postId: "post_synthetic" },
  };

  const describing = {
    body: { altText: "A synthetic image" },
    path: { mediaId: "media_synthetic" },
  };

  const failures: readonly Step[] = [
    answer(408, "0"),
    answer(500, "0"),
    answer(502, "0"),
    answer(503, "0"),
    answer(504, "0"),
    new TypeError("fetch failed"),
    "hang",
  ];

  /** Each keyed write, sent through `peal` with 20 ms an attempt. */
  const keyedWrites = (peal: Peal) => ({
    PATCH: async () =>
      await peal.media.describe({ ...describing, meta: { timeoutMs: 20 } }),
    POST: async () =>
      await peal.posts.create({ body: post, meta: { timeoutMs: 20 } }),
    PUT: async () =>
      await peal.posts.tag({ ...tagging, meta: { timeoutMs: 20 } }),
  });

  it("sends a PUT, POST or PATCH again with the same key and body after a 408, a 5xx, a dropped connection or a timeout", async () => {
    const cases = failures.flatMap((failure) =>
      (["PUT", "POST", "PATCH"] as const).map((method) => ({
        failure,
        method,
      }))
    );

    await Promise.all(
      cases.map(async ({ failure, method }) => {
        const { peal, sent } = pealOver([failure, ok()]);

        const { data } = await keyedWrites(peal)[method]();

        expect(data).toStrictEqual({ id: "synthetic" });
        expect(sent.map((request) => request.method)).toStrictEqual([
          method,
          method,
        ]);

        const { bodies, keys } = await keysAndBodies(sent);

        expect(keys.size).toBe(1);
        expect([...keys][0]).toBeTruthy();
        expect(bodies.size).toBe(1);
      })
    );
  });

  it("sends a POST carrying a key of the caller's again with that key", async () => {
    const { peal, sent } = pealOver([answer(503, "0"), ok()]);

    const { data } = await peal.posts.create({
      body: post,
      headers: { "idempotency-key": "synthetic-caller-key" },
    });

    expect(data).toStrictEqual({ id: "synthetic" });
    expect(
      sent.map((request) => request.headers.get("idempotency-key"))
    ).toStrictEqual(["synthetic-caller-key", "synthetic-caller-key"]);

    const { bodies } = await keysAndBodies(sent);

    expect(bodies).toStrictEqual(new Set([JSON.stringify(post)]));
  });

  it("sends once the operations the server runs again under a key, unless their meta sets idempotent", async () => {
    const calls = [
      async (peal: Peal, idempotent?: boolean) =>
        await peal.webhooks.create({
          body: {
            eventTypes: ["post.published"],
            url: "https://hooks.example.test/peal",
          },
          meta: { idempotent },
        }),
      async (peal: Peal, idempotent?: boolean) =>
        await peal.webhooks.rotateSecret({
          meta: { idempotent },
          path: { webhookId: "webhook_synthetic" },
        }),
      async (peal: Peal, idempotent?: boolean) =>
        await peal.media.create({
          body: { byteSize: 1024, contentType: "image/png" },
          meta: { idempotent },
        }),
      async (peal: Peal, idempotent?: boolean) =>
        await peal.connectLinks.create({
          body: { platforms: ["bluesky"] },
          meta: { idempotent },
        }),
      async (peal: Peal, idempotent?: boolean) =>
        await peal.adsCreatives.generateAdPreview({
          body: {
            adAccountId: "act_synthetic",
            creative: { creativeId: "creative_synthetic" },
            format: "MOBILE_FEED_STANDARD",
          },
          meta: { idempotent },
        }),
    ];

    await Promise.all(
      calls.map(async (call) => {
        const byDefault = pealOver([answer(503, "0"), ok()]);
        const marked = pealOver([answer(503, "0"), ok()]);

        await call(byDefault.peal);
        await call(marked.peal, true);

        expect(byDefault.sent).toHaveLength(1);
        expect(byDefault.sent[0]?.headers.has("idempotency-key")).toBe(true);
        expect(marked.sent).toHaveLength(2);
      })
    );
  });

  it("sends a POST again after a 429 that says when", async () => {
    const { peal, sent } = pealOver([answer(429, "0"), ok()]);

    const { data } = await peal.posts.create({ body: post });

    expect(data).toStrictEqual({ id: "synthetic" });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.headers.get("idempotency-key")).toBe(
      sent[1]?.headers.get("idempotency-key")
    );
  });

  it("returns a 429 that does not say when, as an hourly limit answers", async () => {
    const { peal, sent } = pealOver([
      Response.json(
        {
          _tag: "ConnectRateLimited",
          code: "connect_rate_limited",
          message: "Too many connections this hour.",
          requestId: "req_synthetic",
        },
        { status: 429 }
      ),
      ok(),
    ]);

    const { error } = await peal.workspace.get();

    expect(error).toMatchObject({
      code: "connect_rate_limited",
      httpStatus: 429,
    });
    expect(sent).toHaveLength(1);
  });

  it("returns a 429 to wait past a minute, with the envelope's retryAfterSeconds", async () => {
    const { peal, sent } = pealOver([
      Response.json(
        {
          _tag: "RateLimited",
          code: "rate_limited",
          limit: 60,
          message: "Rate limit exceeded.",
          requestId: "req_synthetic",
          retryAfterSeconds: 120,
        },
        { headers: { "retry-after": "120" }, status: 429 }
      ),
    ]);

    const { error } = await peal.workspace.get();

    expect(error).toMatchObject({ retryAfterSeconds: 120 });
    expect(sent).toHaveLength(1);
  });

  it("sends a bulk import once, whatever its importKey, unless it is marked idempotent", async () => {
    const body = { csv: "text\nsynthetic", importKey: "synthetic-import" };
    const once503 = pealOver([answer(503, "0"), ok()]);
    const marked = pealOver([answer(503, "0"), ok()]);

    await once503.peal.posts.bulkImport({ body });
    await marked.peal.posts.bulkImport({ body, meta: { idempotent: true } });

    expect(once503.sent).toHaveLength(1);
    expect(marked.sent).toHaveLength(2);
  });

  it("sends a GET again after a 5xx", async () => {
    const { peal, sent } = pealOver([answer(503, "0"), ok()]);

    const { data } = await peal.workspace.get();

    expect(data).toStrictEqual({ id: "synthetic" });
    expect(sent).toHaveLength(2);
  });

  it("takes maxRetries from the call's meta, then the client's", async () => {
    const perCall = pealOver([answer(503, "0"), ok()]);
    const script = scripted(answer(503, "0"), ok());

    const none = createPeal({
      apiKey: "peal_synthetic_key",
      fetch: script.fetch,
      maxRetries: 0,
    });

    await perCall.peal.workspace.get({ meta: { maxRetries: 0 } });
    await none.workspace.get();

    expect(perCall.sent).toHaveLength(1);
    expect(script.sent).toHaveLength(1);
  });

  it("times out a POST on every attempt, saying the server may still be working", async () => {
    const { peal, sent } = pealOver(["hang"]);

    const { error } = await peal.posts.create({
      body: post,
      meta: { maxRetries: 1, timeoutMs: 20 },
    });

    expect(error).toBeInstanceOf(PealTimeoutError);
    expect(error instanceof PealTimeoutError && error.timeoutMs).toBe(20);
    expect(error instanceof PealTimeoutError && error.message).toMatch(
      /still be working/u
    );
    expect(sent).toHaveLength(2);
  });

  it("times out a GET whose answer's body stalls, and sends it again", async () => {
    const { peal, sent } = pealOver(["endless-body"]);

    const { error } = await peal.workspace.get({ meta: { timeoutMs: 20 } });

    expect(error).toBeInstanceOf(PealTimeoutError);
    expect(error instanceof PealTimeoutError && error.timeoutMs).toBe(20);
    expect(sent).toHaveLength(3);
  });

  it("sends a GET again when the connection drops while its body is read", async () => {
    const { peal, sent } = pealOver(["dropped-body", ok()]);

    const { data } = await peal.workspace.get();

    expect(data).toStrictEqual({ id: "synthetic" });
    expect(sent).toHaveLength(2);
  });

  it("throws a POST whose body keeps dropping as a PealConnectionError carrying its key, after every attempt", async () => {
    const { peal, sent } = pealOver(["dropped-body"]);

    let failure: unknown;

    try {
      await peal.posts.create({
        body: post,
        meta: { maxRetries: 1 },
        throwOnError: true,
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(PealConnectionError);
    expect(sent).toHaveLength(2);
    expect(sent[0]?.headers.get("idempotency-key")).toBe(
      sent[1]?.headers.get("idempotency-key")
    );
    expect(
      failure instanceof PealConnectionError &&
        failure.request?.headers.get("idempotency-key")
    ).toBe(sent[0]?.headers.get("idempotency-key"));
  });

  it("sends an ads write once, since the ad network may have acted, unless its meta sets idempotent", async () => {
    const calls = [
      async (peal: Peal, idempotent?: boolean) =>
        await peal.ads.createCampaign({
          body: {
            adAccountId: "act_synthetic",
            name: "Synthetic campaign",
            objective: "traffic",
          },
          meta: { idempotent },
        }),
      async (peal: Peal, idempotent?: boolean) =>
        await peal.ads.setCampaignStatus({
          body: { adAccountId: "act_synthetic", status: "paused" },
          meta: { idempotent },
          path: { campaignId: "campaign_synthetic" },
        }),
    ];

    await Promise.all(
      calls.map(async (call) => {
        const byDefault = pealOver([answer(503, "0"), ok()]);
        const marked = pealOver([answer(503, "0"), ok()]);

        await call(byDefault.peal);
        await call(marked.peal, true);

        expect(byDefault.sent).toHaveLength(1);
        expect(byDefault.sent[0]?.headers.has("idempotency-key")).toBe(true);
        expect(marked.sent).toHaveLength(2);
      })
    );
  });

  it("sends a PUT, POST or PATCH once when its meta sets idempotent to false, and a DELETE set to false once", async () => {
    const refused = await Promise.all(
      (["PUT", "POST", "PATCH", "DELETE"] as const).map(async (method) => {
        const { peal, sent } = pealOver([answer(503, "0"), ok()]);
        const meta = { idempotent: false };

        if (method === "PUT") {
          await peal.posts.tag({ ...tagging, meta });
        } else if (method === "POST") {
          await peal.posts.create({ body: post, meta });
        } else if (method === "PATCH") {
          await peal.media.describe({ ...describing, meta });
        } else {
          await peal.tags.remove({ meta, path: { tagId: "tag_synthetic" } });
        }

        return sent.length;
      })
    );

    expect(refused).toStrictEqual([1, 1, 1, 1]);
  });

  it("sends again, once its Retry-After passes, a call refused because the same one still runs under its key", async () => {
    const { peal, sent } = pealOver([keyInUse("0"), ok()]);

    const { data } = await peal.posts.tag(tagging);

    expect(data).toStrictEqual({ id: "synthetic" });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.headers.get("idempotency-key")).toBe(
      sent[1]?.headers.get("idempotency-key")
    );
  });

  it("returns the 409 of a key in use once the retries are spent, or at once for a call not sent again", async () => {
    const spent = pealOver([keyInUse("0"), keyInUse("0"), keyInUse("0")]);
    const refused = pealOver([keyInUse("0"), ok()]);
    const other = pealOver([answer(409, "0"), ok()]);

    const { error: spentError } = await spent.peal.posts.tag(tagging);

    const { error: refusedError } = await refused.peal.posts.tag({
      ...tagging,
      meta: { idempotent: false },
    });

    const { error: otherError } = await other.peal.posts.tag(tagging);

    expect(spentError).toBeInstanceOf(PealApiError);
    expect(spentError).toMatchObject({ code: "idempotency_key_in_use" });
    expect(spent.sent).toHaveLength(3);
    expect(refusedError).toMatchObject({ code: "idempotency_key_in_use" });
    expect(refused.sent).toHaveLength(1);
    expect(otherError).toMatchObject({ code: "synthetic" });
    expect(other.sent).toHaveLength(1);
  });

  it("gives back the caller's own timeout as its reason, when it fires during the attempt", async () => {
    const { peal, sent } = pealOver(["hang"]);

    const { error } = await peal.workspace.get({
      signal: AbortSignal.timeout(10),
    });

    expect(error).not.toBeInstanceOf(PealTimeoutError);
    expect(error).toMatchObject({ name: "TimeoutError" });
    expect(sent).toHaveLength(1);
  });

  it("gives back the caller's own timeout as its reason, when it fires during the body", async () => {
    const { peal, sent } = pealOver(["endless-body"]);

    const { error } = await peal.workspace.get({
      signal: AbortSignal.timeout(10),
    });

    expect(error).not.toBeInstanceOf(PealTimeoutError);
    expect(error).toMatchObject({ name: "TimeoutError" });
    expect(sent).toHaveLength(1);
  });

  it("refuses a limit that is not a whole number in range, before sending", async () => {
    expect(() => createPeal({ apiKey: "k", maxRetries: -1 })).toThrow(
      RangeError
    );
    expect(() => createPeal({ apiKey: "k", maxRetries: 1.5 })).toThrow(
      RangeError
    );
    expect(() => createPeal({ apiKey: "k", timeoutMs: 0 })).toThrow(RangeError);
    expect(() => createPeal({ apiKey: "k", timeoutMs: 2 ** 31 })).toThrow(
      RangeError
    );
    expect(() =>
      createPeal({ apiKey: "k", timeoutMs: Number.POSITIVE_INFINITY })
    ).not.toThrow();

    const { peal, sent } = pealOver([ok()]);
    const { error } = await peal.workspace.get({ meta: { timeoutMs: 0 } });

    expect(error).toBeInstanceOf(RangeError);
    expect(sent).toHaveLength(0);
  });

  it("leaves a call made with its own fetch alone", async () => {
    const { peal } = pealOver([ok()]);
    const own = scripted(answer(503, "0"), ok());

    const { response } = await peal.workspace.get({ fetch: own.fetch });

    expect(response?.status).toBe(503);
    expect(own.sent).toHaveLength(1);
  });
});

// Compile-time checks, held by `peal-sdk:typecheck`.

/** `meta` takes the client's settings and refuses a misspelt one. */
export const withMeta = async (peal: Peal): Promise<void> => {
  await peal.posts.list({
    meta: { idempotent: false, maxRetries: 0, timeoutMs: 5000 },
  });
  // @ts-expect-error: `maxRetry` is not a setting.
  await peal.posts.list({ meta: { maxRetry: 0 } });
};

/** The same holds for the declarations a client of the package reads. */
export const withPublishedMeta = async (peal: PublishedPeal): Promise<void> => {
  await peal.posts.list({ meta: { maxRetries: 0 } });
  // @ts-expect-error: `maxRetry` is not a setting.
  await peal.posts.list({ meta: { maxRetry: 0 } });
};
