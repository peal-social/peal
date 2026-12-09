import { once } from "node:events";

import { describe, expect, it } from "vitest";

import { abortErrorOf } from "../src/abortable.ts";
import {
  createPeal,
  MediaWaitError,
  PealApiError,
  waitForMedia,
} from "../src/index.ts";
import type { Media } from "../src/index.ts";

interface ApiErrorPayload {
  readonly _tag: string;
  readonly code: string;
  readonly message: string;
  readonly requestId: string;
}

type MockPayload = Media | ApiErrorPayload;

const makeMedia = (overrides: Partial<Media> = {}): Media => ({
  altText: "Synthetic test image",
  byteSize: 2048,
  contentType: "image/png",
  createdAt: "2026-12-07T00:00:00.000Z",
  fileName: "synthetic.png",
  id: "0190f3a0-0000-7000-8000-00000000m001",
  kind: "image",
  metadata: {
    codec: null,
    durationMs: null,
    height: 630,
    pages: null,
    width: 1200,
  },
  probeFailure: null,
  rejection: null,
  status: "ready",
  usedBy: [],
  ...overrides,
});

const jsonResponse = (body: MockPayload, status = 200): Response =>
  Response.json(body, { status });

const mockFetch = (fn: () => Response): typeof globalThis.fetch => {
  const impl = async (): Promise<Response> => await Promise.resolve(fn());

  // SAFETY: Bun's `typeof fetch` adds `preconnect`; attaching the global
  // `fetch.preconnect` satisfies the exact runtime and type contract in tests.
  return Object.assign(impl, {
    preconnect: globalThis.fetch.preconnect,
  }) as typeof globalThis.fetch;
};

describe("waitForMedia", () => {
  it("returns immediately when the media is already ready", async () => {
    let calls = 0;
    const ready = makeMedia({ status: "ready" });

    const peal = createPeal({
      apiKey: "peal_synthetic_test",
      baseUrl: "http://localhost:8787",
      fetch: mockFetch(() => {
        calls += 1;

        return jsonResponse(ready);
      }),
    });

    const result = await waitForMedia({
      peal,
      intervalMs: 1,
      mediaId: ready.id,
      timeoutMs: 1000,
    });

    expect(calls).toBe(1);
    expect(result).toEqual(ready);
  });

  it("polls checking and uploaded states until the media becomes ready", async () => {
    const ready = makeMedia({ status: "ready" });

    const responses = [
      makeMedia({ metadata: null, status: "checking" }),
      makeMedia({ metadata: null, status: "uploaded" }),
      ready,
    ];

    let index = 0;

    const peal = createPeal({
      apiKey: "peal_synthetic_test",
      baseUrl: "http://localhost:8787",
      fetch: mockFetch(() => {
        const next = responses[Math.min(index, responses.length - 1)] ?? ready;

        index += 1;

        return jsonResponse(next);
      }),
    });

    const result = await waitForMedia({
      peal,
      intervalMs: 1,
      mediaId: "0190f3a0-0000-7000-8000-00000000m001",
      timeoutMs: 1000,
    });

    expect(index).toBe(3);
    expect(result.status).toBe("ready");
  });

  it("goes on waiting when the client sends a read again after 500s", async () => {
    const ready = makeMedia({ status: "ready" });
    let calls = 0;

    const peal = createPeal({
      apiKey: "peal_synthetic_test",
      baseUrl: "http://localhost:8787",
      fetch: mockFetch(() => {
        calls += 1;

        return calls <= 2
          ? Response.json(
              {
                _tag: "InternalError",
                code: "internal_error",
                message: "The server failed to answer.",
                requestId: "req-synthetic-500",
              },
              { headers: { "retry-after": "0" }, status: 500 }
            )
          : jsonResponse(ready);
      }),
    });

    const result = await waitForMedia({
      peal,
      intervalMs: 1,
      mediaId: ready.id,
      timeoutMs: 1000,
    });

    expect(calls).toBe(3);
    expect(result.status).toBe("ready");
  });

  it("throws MediaWaitError immediately when the media is rejected", async () => {
    const rejected = makeMedia({
      metadata: null,
      rejection: "typeMismatch",
      status: "rejected",
    });

    const peal = createPeal({
      apiKey: "peal_synthetic_test",
      baseUrl: "http://localhost:8787",
      fetch: mockFetch(() => jsonResponse(rejected)),
    });

    await expect(
      waitForMedia({ peal, intervalMs: 1, mediaId: rejected.id })
    ).rejects.toMatchObject({
      code: "media_rejected",
      mediaId: rejected.id,
      name: "MediaWaitError",
      rejection: "typeMismatch",
      status: "rejected",
    });
  });

  it("throws MediaWaitError when probing fails while status remains uploaded", async () => {
    const failedProbe = makeMedia({
      metadata: null,
      probeFailure: "corruptImage",
      status: "uploaded",
    });

    const peal = createPeal({
      apiKey: "peal_synthetic_test",
      baseUrl: "http://localhost:8787",
      fetch: mockFetch(() => jsonResponse(failedProbe)),
    });

    await expect(
      waitForMedia({ peal, intervalMs: 1, mediaId: failedProbe.id })
    ).rejects.toMatchObject({
      code: "probe_failed",
      mediaId: failedProbe.id,
      name: "MediaWaitError",
      probeFailure: "corruptImage",
      status: "uploaded",
    });
  });

  it("throws MediaWaitError with API details when peal.media.get returns an error", async () => {
    const peal = createPeal({
      apiKey: "peal_synthetic_test",
      baseUrl: "http://localhost:8787",
      fetch: mockFetch(() =>
        jsonResponse(
          {
            _tag: "MediaNotFound",
            code: "media_not_found",
            message: "No file of the workspace has this id.",
            requestId: "req-synthetic-404",
          },
          404
        )
      ),
    });

    let caught: unknown;

    try {
      await waitForMedia({ peal, intervalMs: 1, mediaId: "missing-id" });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(MediaWaitError);
    expect(caught).toMatchObject({
      apiCode: "media_not_found",
      code: "api_error",
      mediaId: "missing-id",
      requestId: "req-synthetic-404",
    });
    expect(caught instanceof MediaWaitError && caught.cause).toBeInstanceOf(
      PealApiError
    );
  });

  it("rejects with the abort reason when the signal fires while peal.media.get is in flight", async () => {
    const controller = new AbortController();
    let fetchCalls = 0;

    // A fetch that answers only when its request is aborted, as fetch does.
    const impl = async (
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> => {
      const request = new Request(input, init);
      fetchCalls += 1;

      await once(request.signal, "abort");

      throw abortErrorOf(request.signal);
    };

    const peal = createPeal({
      apiKey: "peal_synthetic_test",
      baseUrl: "http://localhost:8787",
      fetch: Object.assign(impl, { preconnect: globalThis.fetch.preconnect }),
    });

    const promise = waitForMedia({
      peal,
      mediaId: "m-abort-in-flight",
      signal: controller.signal,
    });

    setTimeout(() => {
      controller.abort(new Error("aborted-in-flight"));
    }, 5);

    await expect(promise).rejects.toThrow("aborted-in-flight");
    await expect(promise).rejects.not.toBeInstanceOf(MediaWaitError);
    expect(fetchCalls).toBe(1);
  });

  it("throws MediaWaitError with code timeout when timeoutMs elapses", async () => {
    const pending = makeMedia({ metadata: null, status: "uploaded" });

    const peal = createPeal({
      apiKey: "peal_synthetic_test",
      baseUrl: "http://localhost:8787",
      fetch: mockFetch(() => jsonResponse(pending)),
    });

    await expect(
      waitForMedia({
        peal,
        intervalMs: 10,
        mediaId: pending.id,
        timeoutMs: 25,
      })
    ).rejects.toMatchObject({
      code: "timeout",
      mediaId: pending.id,
      name: "MediaWaitError",
      status: "uploaded",
    });
  });

  it("cancels cleanly when AbortSignal is already aborted or fires between polls", async () => {
    const preAborted = new AbortController();
    preAborted.abort(new Error("caller-cancelled"));

    let fetchCalls = 0;

    const peal = createPeal({
      apiKey: "peal_synthetic_test",
      baseUrl: "http://localhost:8787",
      fetch: mockFetch(() => {
        fetchCalls += 1;

        return jsonResponse(makeMedia({ metadata: null, status: "checking" }));
      }),
    });

    await expect(
      waitForMedia({
        peal,
        mediaId: "m-abort-1",
        signal: preAborted.signal,
      })
    ).rejects.toThrow("caller-cancelled");
    expect(fetchCalls).toBe(0);

    const midSleep = new AbortController();

    const promise = waitForMedia({
      peal,
      intervalMs: 5000,
      mediaId: "m-abort-2",
      signal: midSleep.signal,
      timeoutMs: 10_000,
    });

    setTimeout(() => {
      midSleep.abort(new Error("aborted-mid-sleep"));
    }, 15);

    await expect(promise).rejects.toThrow("aborted-mid-sleep");
    expect(fetchCalls).toBe(1);
  });

  it("rejects negative intervalMs or timeoutMs", async () => {
    const peal = createPeal({
      apiKey: "peal_synthetic_test",
      baseUrl: "http://localhost:8787",
      fetch: mockFetch(() => jsonResponse(makeMedia())),
    });

    await expect(
      waitForMedia({ peal, intervalMs: -1, mediaId: "m-1" })
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      waitForMedia({ peal, mediaId: "m-1", timeoutMs: -1 })
    ).rejects.toBeInstanceOf(RangeError);
  });
});
