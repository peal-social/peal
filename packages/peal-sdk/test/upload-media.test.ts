import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { abortErrorOf } from "../src/abortable.ts";
import {
  createPeal,
  MediaWaitError,
  UploadMediaError,
  uploadMedia,
} from "../src/index.ts";
import type {
  ApiKey,
  JsonValue,
  Media,
  Upload,
  UploadMediaOptions,
  UploadMediaSource,
  UploadProgress,
} from "../src/index.ts";
import { uploadMediaWith } from "../src/upload.ts";

// `uploadMedia` against a fake world of two hosts: the API at
// http://api.test, reached through `createPeal`, and the bucket at
// http://store.test, reached through the helper's own `fetch`. Both record
// what they are sent and answer from each test's script. Waits are
// injected, so nothing sleeps for long. Ids and bytes are synthetic.

const apiKey = "peal_synthetic_upload_key";
const mediaId = "0190f3a0-0000-7000-8000-00000000f001";
const later = "2999-01-01T00:00:00.000Z";

const mediaOf = (overrides: Partial<Media> = {}): Media => ({
  altText: null,
  byteSize: 10,
  contentType: "image/png",
  createdAt: "2026-12-08T00:00:00.000Z",
  fileName: null,
  id: mediaId,
  kind: "image",
  metadata: {
    codec: null,
    durationMs: null,
    height: 1,
    pages: null,
    width: 1,
  },
  probeFailure: null,
  rejection: null,
  status: "ready",
  usedBy: [],
  ...overrides,
});

type Planned = Upload["requests"][number];

const putTo = (
  url: string,
  headers: Readonly<Record<string, string>>,
  expiresAt = later
): Planned["request"] => ({
  expiresAt,
  headers: { ...headers },
  method: "PUT",
  url,
});

/** A single request for `size` bytes, as the API signs it. */
const singlePlan = (
  size: number,
  url = "http://store.test/single",
  expiresAt = later
): Upload => ({
  completeBy: null,
  requests: [
    {
      byteSize: size,
      partNumber: null,
      request: putTo(
        url,
        {
          "Content-Length": String(size),
          "content-type": "image/png",
          "if-none-match": "*",
        },
        expiresAt
      ),
    },
  ],
});

/** Numbered parts of these sizes, listed in `order` (part numbers). */
const partsPlan = (
  sizes: readonly number[],
  order: readonly number[] = sizes.map((_, index) => index + 1),
  prefix = "http://store.test/part"
): Upload => ({
  completeBy: null,
  requests: order.map((partNumber) => {
    const byteSize = sizes[partNumber - 1] ?? 0;

    return {
      byteSize,
      partNumber,
      request: putTo(`${prefix}/${partNumber}`, {
        "content-length": String(byteSize),
      }),
    };
  }),
});

const envelope = (code: string, tag: string, extra = {}) => ({
  _tag: tag,
  code,
  message: "Synthetic.",
  requestId: `req_${code}`,
  ...extra,
});

const json = (
  body: Readonly<Record<string, JsonValue>>,
  status = 200,
  headers: Readonly<Record<string, string>> = {}
) => Response.json(body, { headers, status });

type Answer = () => Promise<Response> | Response;

/** Answers in turn, the last one again once the list runs out. */
const inTurn = (...answers: readonly Answer[]): Answer => {
  let next = 0;

  return async () => {
    const answer = answers[Math.min(next, answers.length - 1)];
    next += 1;

    return await (answer?.() ?? json({}));
  };
};

/** A fetch that never answers: it rejects once its request's signal aborts. */
const hangUntilAborted = async (request: Request): Promise<Response> => {
  if (!request.signal.aborted) {
    await once(request.signal, "abort");
  }

  throw abortErrorOf(request.signal);
};

interface Script {
  readonly create?: Answer;
  readonly upload?: Answer;
  readonly complete?: Answer;
  readonly get?: Answer;
  readonly remove?: (request: Request) => Promise<Response>;
  readonly store?: (request: Request) => Promise<Response> | Response;
  readonly peal?: {
    readonly apiKey?: ApiKey;
    readonly workspace?: string;
    readonly headers?: Record<string, string>;
  };
}

interface StoreCall {
  readonly request: Request;
  readonly bytes: Uint8Array;
}

// Like a real fetch, it sends nothing for a request whose signal is
// already aborted.
const fetchOf = (
  impl: (request: Request) => Promise<Response>
): typeof globalThis.fetch =>
  Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);

      if (request.signal.aborted) {
        throw abortErrorOf(request.signal);
      }

      return await impl(request);
    },
    { preconnect: globalThis.fetch.preconnect }
  );

/** The routes of the fake API, by method and path. */
const routeOf = (request: Request): string => {
  const { pathname } = new URL(request.url);

  const rest = pathname.replace(
    `/api/v1/media/${mediaId}`,
    "/api/v1/media/:id"
  );

  return `${request.method} ${rest}`;
};

const world = (script: Script = {}) => {
  const api: Request[] = [];
  const bodies: unknown[] = [];
  const store: StoreCall[] = [];

  const answerApi = async (request: Request): Promise<Response> => {
    api.push(request);

    switch (routeOf(request)) {
      case "POST /api/v1/media": {
        bodies.push(await request.clone().json());

        return await (
          script.create ??
          (() =>
            json({
              media: mediaOf({ status: "pending" }),
              upload: singlePlan(10),
            }))
        )();
      }

      case "GET /api/v1/media/:id/upload": {
        return await (script.upload ?? (() => json(singlePlan(10))))();
      }

      case "POST /api/v1/media/:id/complete": {
        return await (
          script.complete ?? (() => json(mediaOf({ status: "uploaded" })))
        )();
      }

      case "GET /api/v1/media/:id": {
        return await (script.get ?? (() => json(mediaOf())))();
      }

      case "DELETE /api/v1/media/:id": {
        return await (
          script.remove ??
          (async () =>
            await Promise.resolve(new Response(null, { status: 204 })))
        )(request);
      }

      default: {
        return json(envelope("not_found", "NotFound"), 404);
      }
    }
  };

  const answerStore = async (request: Request): Promise<Response> => {
    const bytes = new Uint8Array(await request.clone().arrayBuffer());
    store.push({ bytes, request });

    return await (script.store ?? (() => new Response(null, { status: 200 })))(
      request
    );
  };

  const peal = createPeal({
    apiKey,
    baseUrl: "http://api.test",
    fetch: fetchOf(answerApi),
    ...script.peal,
  });

  const routes = () => api.map(routeOf);

  return { api, bodies, peal, routes, store, storeFetch: fetchOf(answerStore) };
};

/** The waits the helper asked for, and a sleep that records them without waiting. */
const recordedSleeps = () => {
  const waits: number[] = [];

  const sleep = async (ms: number, signal: AbortSignal) => {
    waits.push(ms);

    if (signal.aborted) {
      throw signal.reason;
    }

    await Promise.resolve();
  };

  return { sleep, waits };
};

const bytesOf = (size: number) =>
  Uint8Array.from({ length: size }, (_, index) => index % 256);

const failureOf = async (
  attempt: Promise<Media>
): Promise<UploadMediaError> => {
  try {
    await attempt;
  } catch (error) {
    if (error instanceof UploadMediaError) {
      return error;
    }

    throw error;
  }

  throw new Error("The upload succeeded.");
};

const fast = { pollIntervalMs: 1 } as const;

const busy = () =>
  json(envelope("service_unavailable", "ServiceUnavailable"), 503, {
    "retry-after": "0",
  });

/** A view made in another realm, which `instanceof Uint8Array` does not see. */
const isForeignView = (value: unknown): value is Uint8Array =>
  ArrayBuffer.isView(value) && !(value instanceof Uint8Array);

/** An `ArrayBuffer` made in another realm. */
const isForeignBuffer = (value: unknown): value is ArrayBuffer =>
  Object.prototype.toString.call(value) === "[object ArrayBuffer]" &&
  !(value instanceof ArrayBuffer);

const readBuffer = (): Buffer => Buffer.from("synthetic");
const readView = (): Uint8Array => new Uint8Array(4);

describe("uploadMedia", () => {
  it("declares the file, sends its bytes with the signed headers, completes it and returns it ready", async () => {
    const w = world({
      get: inTurn(
        () => json(mediaOf({ status: "uploaded" })),
        () => json(mediaOf())
      ),
    });

    const file = bytesOf(10);

    const media = await uploadMedia({
      ...fast,
      altText: "Three synthetic vases",
      contentType: "image/png",
      fetch: w.storeFetch,
      file,
      fileName: "vases.png",
      peal: w.peal,
    });

    expect(media.status).toBe("ready");
    expect(w.bodies).toStrictEqual([
      {
        altText: "Three synthetic vases",
        byteSize: 10,
        contentType: "image/png",
        fileName: "vases.png",
      },
    ]);
    expect(w.store).toHaveLength(1);
    expect(w.store[0]?.request.url).toBe("http://store.test/single");
    expect(w.store[0]?.request.method).toBe("PUT");
    expect(w.store[0]?.request.headers.get("content-type")).toBe("image/png");
    expect(w.store[0]?.request.headers.get("if-none-match")).toBe("*");
    expect([...(w.store[0]?.bytes ?? [])]).toStrictEqual([...file]);
    expect(w.routes()).toStrictEqual([
      "POST /api/v1/media",
      "POST /api/v1/media/:id/complete",
      "GET /api/v1/media/:id",
      "GET /api/v1/media/:id",
    ]);
  });

  it("leaves out of the create body what was not given", async () => {
    const w = world();

    await uploadMedia({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(10),
      peal: w.peal,
    });

    expect(w.bodies).toStrictEqual([
      { byteSize: 10, contentType: "image/png" },
    ]);
  });

  it("sends nothing of the Peal client to the bucket, and never sends the bucket's requests through it", async () => {
    const w = world({
      peal: { headers: { "x-custom": "synthetic" }, workspace: "ws_synthetic" },
    });

    await uploadMedia({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(10),
      peal: w.peal,
    });

    const sent = w.store[0]?.request.headers;

    expect(sent).toBeDefined();

    for (const name of [
      "authorization",
      "peal-workspace",
      "idempotency-key",
      "peal-version",
      "peal-sdk",
      "x-custom",
      "content-length",
    ]) {
      expect(sent?.has(name)).toBe(false);
    }

    expect(
      w.api.every((request) => request.url.startsWith("http://api.test/"))
    ).toBe(true);
    expect(
      w.store.every(({ request }) =>
        request.url.startsWith("http://store.test/")
      )
    ).toBe(true);
  });

  it("sends each part of a plan listed out of order with its own slice of a Blob", async () => {
    const w = world({
      create: () =>
        json({
          media: mediaOf({ status: "pending" }),
          upload: partsPlan([4, 4, 2], [3, 1, 2]),
        }),
    });

    const bytes = bytesOf(10);

    await uploadMedia({
      ...fast,
      fetch: w.storeFetch,
      file: new Blob([bytes], { type: "image/png" }),
      peal: w.peal,
    });

    const byUrl = new Map(
      w.store.map(({ bytes: sent, request }) => [request.url, [...sent]])
    );

    expect(byUrl.get("http://store.test/part/1")).toStrictEqual([
      ...bytes.subarray(0, 4),
    ]);
    expect(byUrl.get("http://store.test/part/2")).toStrictEqual([
      ...bytes.subarray(4, 8),
    ]);
    expect(byUrl.get("http://store.test/part/3")).toStrictEqual([
      ...bytes.subarray(8, 10),
    ]);
  });

  it("has four requests to the bucket in flight at most", async () => {
    let inFlight = 0;
    let most = 0;

    const w = world({
      create: () =>
        json({
          media: mediaOf({ status: "pending" }),
          upload: partsPlan([2, 2, 2, 2, 2, 2]),
        }),
      store: async () => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await delay(5);
        inFlight -= 1;

        return new Response(null, { status: 200 });
      },
    });

    await uploadMedia({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(12),
      peal: w.peal,
    });

    expect(w.store).toHaveLength(6);
    expect(most).toBe(4);
  });

  it("takes a File's type and name, and an ArrayBuffer with a contentType", async () => {
    const w = world();

    const file = new File([bytesOf(10)], "synthetic.png", {
      type: "image/png",
    });

    await uploadMedia({ ...fast, fetch: w.storeFetch, file, peal: w.peal });

    expect(w.bodies[0]).toStrictEqual({
      byteSize: 10,
      contentType: "image/png",
      fileName: "synthetic.png",
    });

    const fromBuffer = world();
    const bytes = bytesOf(10);

    await uploadMedia({
      ...fast,
      contentType: "image/png",
      fetch: fromBuffer.storeFetch,
      file: bytes.buffer,
      peal: fromBuffer.peal,
    });

    expect([...(fromBuffer.store[0]?.bytes ?? [])]).toStrictEqual([...bytes]);
  });

  it("refuses bad arguments and an aborted signal before sending anything", async () => {
    const w = world();
    const reason = new Error("synthetic abort");
    const base = { ...fast, fetch: w.storeFetch, peal: w.peal };

    await expect(
      uploadMedia({ ...base, file: new Blob([bytesOf(10)]) })
    ).rejects.toThrow(TypeError);
    await expect(
      uploadMedia({
        ...base,
        contentType: "image/png",
        file: new Uint8Array(0),
      })
    ).rejects.toThrow(RangeError);
    await expect(
      uploadMedia({
        ...base,
        contentType: "image/png",
        file: new Uint8Array(new SharedArrayBuffer(4)),
      })
    ).rejects.toThrow(TypeError);
    await expect(
      uploadMedia({
        ...base,
        contentType: "image/png",
        file: bytesOf(10),
        readyTimeoutMs: -1,
      })
    ).rejects.toThrow(RangeError);
    await expect(
      uploadMedia({
        ...base,
        contentType: "image/png",
        file: bytesOf(10),
        pollIntervalMs: Number.NaN,
      })
    ).rejects.toThrow(RangeError);
    await expect(
      uploadMedia({
        ...base,
        contentType: "image/png",
        file: bytesOf(10),
        signal: AbortSignal.abort(reason),
      })
    ).rejects.toBe(reason);

    expect(w.api).toHaveLength(0);
    expect(w.store).toHaveLength(0);
  });

  it("sends a part again after a 5xx answer or a dropped connection, after the client's backoff", async () => {
    const w = world({
      store: inTurn(
        () => new Response(null, { status: 503 }),
        () => new Response(null, { status: 200 })
      ),
    });

    const { sleep, waits } = recordedSleeps();

    await uploadMediaWith({ random: () => 0, sleep })({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(10),
      peal: w.peal,
    });

    expect(w.store).toHaveLength(2);
    expect(waits).toStrictEqual([500]);

    const dropped = world();
    let calls = 0;

    const flaky = fetchOf(async (request) => {
      calls += 1;

      if (calls === 1) {
        throw new TypeError("fetch failed");
      }

      return await dropped.storeFetch(request);
    });

    await uploadMediaWith({ sleep })({
      ...fast,
      contentType: "image/png",
      fetch: flaky,
      file: bytesOf(10),
      peal: dropped.peal,
    });

    expect(calls).toBe(2);
    expect(dropped.routes()).toContain("POST /api/v1/media/:id/complete");
  });

  it("ends a stalled request to the bucket at its time limit and sends it again", async () => {
    const w = world();
    const signals: AbortSignal[] = [];

    const stalled = fetchOf(async (request) => {
      signals.push(request.signal);

      if (signals.length === 1) {
        return await hangUntilAborted(request);
      }

      return await w.storeFetch(request);
    });

    await uploadMediaWith({ sleep: recordedSleeps().sleep, storeTimeoutMs: 5 })(
      {
        ...fast,
        contentType: "image/png",
        fetch: stalled,
        file: bytesOf(10),
        peal: w.peal,
      }
    );

    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(w.routes()).toContain("POST /api/v1/media/:id/complete");
  });

  it("gives transfer_failed after four stalled attempts, and deletes the media", async () => {
    const w = world();
    let attempts = 0;

    const stalled = fetchOf(async (request) => {
      attempts += 1;

      return await hangUntilAborted(request);
    });

    const error = await failureOf(
      uploadMediaWith({ sleep: recordedSleeps().sleep, storeTimeoutMs: 2 })({
        ...fast,
        contentType: "image/png",
        fetch: stalled,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(attempts).toBe(4);
    expect(error.code).toBe("transfer_failed");
    expect(error.mediaId).toBe(mediaId);
    expect(error.httpStatus).toBeNull();
    expect(error.partNumber).toBeNull();
    expect(w.routes()).toContain("DELETE /api/v1/media/:id");
    expect(w.routes()).not.toContain("POST /api/v1/media/:id/complete");
  });

  it("signs a part again after a 403 and sends it to the new address", async () => {
    const w = world({
      store: inTurn(
        () => new Response(null, { status: 403 }),
        () => new Response(null, { status: 200 })
      ),
      upload: () => json(singlePlan(10, "http://store.test/single-again")),
    });

    await uploadMedia({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(10),
      peal: w.peal,
    });

    expect(w.store.map(({ request }) => request.url)).toStrictEqual([
      "http://store.test/single",
      "http://store.test/single-again",
    ]);
    expect(
      w.routes().filter((route) => route.endsWith("/upload"))
    ).toHaveLength(1);
  });

  it("gives transfer_failed with the part and the 403 after a second 403, deletes the media and does not complete it", async () => {
    const w = world({
      create: () =>
        json({
          media: mediaOf({ status: "pending" }),
          upload: partsPlan([6, 4]),
        }),
      store: (request) =>
        new Response(null, { status: request.url.endsWith("/2") ? 403 : 200 }),
      upload: () => json(partsPlan([6, 4], [1, 2], "http://store.test/again")),
    });

    const error = await failureOf(
      uploadMedia({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(error.code).toBe("transfer_failed");
    expect(error.partNumber).toBe(2);
    expect(error.httpStatus).toBe(403);
    expect(error.mediaId).toBe(mediaId);
    expect(w.routes()).toContain("DELETE /api/v1/media/:id");
    expect(w.routes()).not.toContain("POST /api/v1/media/:id/complete");
  });

  it("signs a request that has expired before sending it, so the old address is never used", async () => {
    const w = world({
      create: () =>
        json({
          media: mediaOf({ status: "pending" }),
          upload: singlePlan(
            10,
            "http://store.test/old",
            "2000-01-01T00:00:00.000Z"
          ),
        }),
      upload: () => json(singlePlan(10, "http://store.test/new")),
    });

    await uploadMedia({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(10),
      peal: w.peal,
    });

    expect(w.store.map(({ request }) => request.url)).toStrictEqual([
      "http://store.test/new",
    ]);
    expect(w.routes().indexOf("GET /api/v1/media/:id/upload")).toBe(1);
  });

  it("gives api_error when signing again is refused, and deletes the media", async () => {
    const w = world({
      store: () => new Response(null, { status: 403 }),
      upload: () => json(envelope("upload_expired", "UploadExpired"), 410),
    });

    const error = await failureOf(
      uploadMedia({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(error.code).toBe("api_error");
    expect(error.apiCode).toBe("upload_expired");
    expect(error.httpStatus).toBe(410);
    expect(error.requestId).toBe("req_upload_expired");
    expect(error.mediaId).toBe(mediaId);
    expect(w.routes()).toContain("DELETE /api/v1/media/:id");
  });

  it("asks for the plan again while the parts are not open, waiting a second between asks", async () => {
    const w = world({
      create: () =>
        json({
          media: mediaOf({ status: "pending" }),
          upload: { completeBy: null, requests: [] },
        }),
      upload: inTurn(
        () => json(envelope("parts_not_open", "PartsNotOpen"), 409),
        () => json(partsPlan([5, 5]))
      ),
    });

    const { sleep, waits } = recordedSleeps();

    await uploadMediaWith({ sleep })({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(10),
      peal: w.peal,
    });

    expect(waits).toStrictEqual([1000]);
    expect(w.store).toHaveLength(2);
    expect(
      w.routes().filter((route) => route.endsWith("/upload"))
    ).toHaveLength(2);
  });

  it("gives api_error after ten asks while the parts stay closed, and deletes the media", async () => {
    const w = world({
      create: () =>
        json({
          media: mediaOf({ status: "pending" }),
          upload: { completeBy: null, requests: [] },
        }),
      upload: () => json({ completeBy: null, requests: [] }),
    });

    const error = await failureOf(
      uploadMediaWith({ sleep: recordedSleeps().sleep })({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(error.code).toBe("api_error");
    expect(
      w.routes().filter((route) => route.endsWith("/upload"))
    ).toHaveLength(10);
    expect(w.store).toHaveLength(0);
    expect(w.routes()).toContain("DELETE /api/v1/media/:id");
  });

  it("gives api_error when signing a part again answers no request, and deletes the media", async () => {
    const w = world({
      create: () =>
        json({
          media: mediaOf({ status: "pending" }),
          upload: partsPlan([6, 4]),
        }),
      store: async (request) => {
        if (request.url.endsWith("/1")) {
          return new Response(null, { status: 200 });
        }

        // The first part is stored before this one is refused.
        await delay(10);

        return new Response(null, { status: 403 });
      },
      upload: () => json({ completeBy: null, requests: [] }),
    });

    const error = await failureOf(
      uploadMediaWith({ sleep: recordedSleeps().sleep })({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(error.code).toBe("api_error");
    expect(w.routes()).not.toContain("POST /api/v1/media/:id/complete");
    expect(w.routes()).toContain("DELETE /api/v1/media/:id");
  });

  it("gives transfer_failed with its number for a numbered part answered 412", async () => {
    const w = world({
      create: () =>
        json({
          media: mediaOf({ status: "pending" }),
          upload: partsPlan([6, 4]),
        }),
      store: (request) =>
        new Response(null, { status: request.url.endsWith("/2") ? 412 : 200 }),
    });

    const error = await failureOf(
      uploadMedia({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(error.code).toBe("transfer_failed");
    expect(error.partNumber).toBe(2);
    expect(w.routes()).not.toContain("POST /api/v1/media/:id/complete");
  });

  it("sends a request the bucket answers 400 once, with no wait", async () => {
    const w = world({ store: () => new Response(null, { status: 400 }) });
    const { sleep, waits } = recordedSleeps();

    const error = await failureOf(
      uploadMediaWith({ sleep })({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(error.code).toBe("transfer_failed");
    expect(w.store).toHaveLength(1);
    expect(waits).toStrictEqual([]);
  });

  it("asks once to sign again when several parts are refused with 403 at once", async () => {
    const refusedOnce = new Set<string>();

    const w = world({
      create: () =>
        json({
          media: mediaOf({ status: "pending" }),
          upload: partsPlan([3, 3, 4]),
        }),
      store: (request) => {
        const first = !refusedOnce.has(request.url);
        refusedOnce.add(request.url);

        return new Response(null, { status: first ? 403 : 200 });
      },
      upload: () => json(partsPlan([3, 3, 4])),
    });

    await uploadMedia({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(10),
      peal: w.peal,
    });

    expect(
      w.routes().filter((route) => route.endsWith("/upload"))
    ).toHaveLength(1);
  });

  it("returns a media the create answered as no longer pending, sending nothing and deleting nothing", async () => {
    const w = world({
      create: () =>
        json({
          media: mediaOf({ status: "ready" }),
          upload: { completeBy: null, requests: [] },
        }),
    });

    const media = await uploadMedia({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(10),
      peal: w.peal,
    });

    expect(media.status).toBe("ready");
    expect(w.store).toHaveLength(0);
    expect(w.routes()).toStrictEqual([
      "POST /api/v1/media",
      "GET /api/v1/media/:id",
    ]);
  });

  it("deletes the media when the signal aborts as the create answers", async () => {
    const controller = new AbortController();
    const reason = new Error("synthetic abort");

    const w = world({
      create: () => {
        controller.abort(reason);

        return json({
          media: mediaOf({ status: "pending" }),
          upload: singlePlan(10),
        });
      },
    });

    await expect(
      uploadMedia({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
        signal: controller.signal,
      })
    ).rejects.toBe(reason);

    expect(w.store).toHaveLength(0);
    expect(w.routes()).toContain("DELETE /api/v1/media/:id");
  });

  it("deletes the media when the signal aborts after the last request is stored, before completing", async () => {
    const controller = new AbortController();
    const reason = new Error("synthetic abort");
    const w = world();

    await expect(
      uploadMedia({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        onProgress: () => {
          controller.abort(reason);
        },
        peal: w.peal,
        signal: controller.signal,
      })
    ).rejects.toBe(reason);

    expect(w.routes()).toContain("DELETE /api/v1/media/:id");
    expect(w.routes()).not.toContain("POST /api/v1/media/:id/complete");
  });

  it("bounds the cleanup by its limit, even while the key function is slow", async () => {
    let calls = 0;

    const w = world({
      peal: {
        apiKey: async () => {
          calls += 1;

          if (calls > 1) {
            // A secret store that never answers.
            await once(new EventTarget(), "never");
          }

          return apiKey;
        },
      },
      store: () => new Response(null, { status: 400 }),
    });

    const error = await failureOf(
      uploadMediaWith({ cleanupTimeoutMs: 20 })({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(error.code).toBe("transfer_failed");
  });

  it("takes bytes made in another realm", async () => {
    const w = world();
    const view: unknown = runInNewContext("new Uint8Array(10)");
    const buffer: unknown = runInNewContext("new ArrayBuffer(10)");

    if (!(isForeignView(view) && isForeignBuffer(buffer))) {
      throw new TypeError("expected a view and a buffer");
    }

    await Promise.all(
      [view, buffer].map(
        async (file) =>
          await uploadMedia({
            ...fast,
            contentType: "image/png",
            fetch: w.storeFetch,
            file,
            peal: w.peal,
          })
      )
    );

    expect(w.store).toHaveLength(2);
  });

  it("counts a 412 on a single request as stored by an earlier attempt", async () => {
    const w = world({ store: () => new Response(null, { status: 412 }) });

    await uploadMedia({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(10),
      peal: w.peal,
    });

    expect(w.store).toHaveLength(1);
    expect(w.routes()).toContain("POST /api/v1/media/:id/complete");
  });

  it("gives api_error when the API refuses the file, and sends nothing else", async () => {
    const w = world({
      create: () =>
        json(envelope("unsupported_media_type", "UnsupportedMediaType"), 415),
    });

    const error = await failureOf(
      uploadMedia({
        ...fast,
        contentType: "text/x-synthetic",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(error.code).toBe("api_error");
    expect(error.apiCode).toBe("unsupported_media_type");
    expect(error.httpStatus).toBe(415);
    expect(error.mediaId).toBeUndefined();
    expect(w.store).toHaveLength(0);
    expect(w.routes()).toStrictEqual(["POST /api/v1/media"]);
  });

  it("sends create and complete again after a 5xx answer, under the same idempotency key", async () => {
    const w = world({
      complete: inTurn(busy, () => json(mediaOf({ status: "uploaded" }))),
      create: inTurn(busy, () =>
        json({ media: mediaOf({ status: "pending" }), upload: singlePlan(10) })
      ),
    });

    await uploadMedia({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(10),
      peal: w.peal,
    });

    const keysOf = (route: string) =>
      w.api
        .filter((request) => routeOf(request) === route)
        .map((request) => request.headers.get("idempotency-key"));

    const creates = keysOf("POST /api/v1/media");
    const completes = keysOf("POST /api/v1/media/:id/complete");

    expect(creates).toHaveLength(2);
    expect(new Set(creates).size).toBe(1);
    expect(completes).toHaveLength(2);
    expect(new Set(completes).size).toBe(1);
  });

  it("gives media_rejected when completion is refused, and keeps the media", async () => {
    const w = world({
      complete: () =>
        json(
          envelope("media_rejected", "MediaRejected", {
            reason: "sizeMismatch",
          }),
          422
        ),
    });

    const error = await failureOf(
      uploadMedia({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(error.code).toBe("media_rejected");
    expect(error.rejection).toBe("sizeMismatch");
    expect(error.mediaId).toBe(mediaId);
    expect(w.routes()).not.toContain("DELETE /api/v1/media/:id");
  });

  it("gives api_error when completion keeps failing, and keeps the media", async () => {
    const w = world({
      complete: () =>
        json(envelope("internal_error", "InternalError"), 500, {
          "retry-after": "0",
        }),
    });

    const error = await failureOf(
      uploadMedia({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(error.code).toBe("api_error");
    expect(error.httpStatus).toBe(500);
    expect(
      w.routes().filter((route) => route.endsWith("/complete"))
    ).toHaveLength(3);
    expect(w.routes()).not.toContain("DELETE /api/v1/media/:id");
  });

  it("gives the wait's failures as UploadMediaError with the same code", async () => {
    const cases = [
      {
        code: "media_rejected",
        get: () =>
          json(mediaOf({ rejection: "typeMismatch", status: "rejected" })),
      },
      {
        code: "probe_failed",
        get: () =>
          json(mediaOf({ probeFailure: "unreadable", status: "uploaded" })),
      },
      { code: "timeout", get: () => json(mediaOf({ status: "uploaded" })) },
    ] as const;

    const errors = await Promise.all(
      cases.map(async ({ get }) => {
        const w = world({ get });

        return await failureOf(
          uploadMedia({
            ...fast,
            contentType: "image/png",
            fetch: w.storeFetch,
            file: bytesOf(10),
            peal: w.peal,
            readyTimeoutMs: 5,
          })
        );
      })
    );

    expect(errors.map((error) => error.code)).toStrictEqual(
      cases.map(({ code }) => code)
    );
    expect(errors.every((error) => error.cause instanceof MediaWaitError)).toBe(
      true
    );
    expect(errors.every((error) => error.mediaId === mediaId)).toBe(true);
    expect(errors[0]?.rejection).toBe("typeMismatch");
    expect(errors[1]?.probeFailure).toBe("unreadable");
    expect(errors[2]?.status).toBe("uploaded");
  });

  it("rejects with the signal's reason when aborted during a request to the bucket, and deletes the media", async () => {
    const controller = new AbortController();
    const reason = new Error("synthetic abort");

    const w = world({
      store: async (request) => {
        controller.abort(reason);

        return await hangUntilAborted(request);
      },
    });

    await expect(
      uploadMedia({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
        signal: controller.signal,
      })
    ).rejects.toBe(reason);

    expect(w.store[0]?.request.signal.aborted).toBe(true);
    expect(w.routes()).toContain("DELETE /api/v1/media/:id");
    expect(w.routes()).not.toContain("POST /api/v1/media/:id/complete");
  });

  it("bounds the cleanup delete, sends it once, and still rejects with the signal's reason", async () => {
    const controller = new AbortController();
    const reason = new Error("synthetic abort");

    const w = world({
      remove: hangUntilAborted,
      store: async (request) => {
        controller.abort(reason);

        return await hangUntilAborted(request);
      },
    });

    const started = Date.now();

    await expect(
      uploadMediaWith({ cleanupTimeoutMs: 20 })({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
        signal: controller.signal,
      })
    ).rejects.toBe(reason);

    expect(Date.now() - started).toBeLessThan(1000);
    expect(
      w.routes().filter((route) => route.startsWith("DELETE"))
    ).toHaveLength(1);
  });

  it("sends a failed cleanup delete once and gives the upload's own failure", async () => {
    const w = world({
      remove: async () =>
        await Promise.resolve(
          json(envelope("service_unavailable", "ServiceUnavailable"), 503)
        ),
      store: () => new Response(null, { status: 400 }),
    });

    const error = await failureOf(
      uploadMedia({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        peal: w.peal,
      })
    );

    expect(error.code).toBe("transfer_failed");
    expect(error.httpStatus).toBe(400);
    expect(
      w.routes().filter((route) => route.startsWith("DELETE"))
    ).toHaveLength(1);
  });

  it("reports progress once per request stored, ending at the file's size", async () => {
    const w = world({
      create: () =>
        json({
          media: mediaOf({ status: "pending" }),
          upload: partsPlan([4, 4, 2]),
        }),
    });

    const seen: UploadProgress[] = [];

    await uploadMedia({
      ...fast,
      contentType: "image/png",
      fetch: w.storeFetch,
      file: bytesOf(10),
      onProgress: (progress) => {
        seen.push(progress);
      },
      peal: w.peal,
    });

    expect(seen).toHaveLength(3);
    expect(
      seen.every(
        ({ sentBytes }, index) =>
          index === 0 || sentBytes > (seen[index - 1]?.sentBytes ?? 0)
      )
    ).toBe(true);
    expect(seen.at(-1)).toStrictEqual({ sentBytes: 10, totalBytes: 10 });
  });

  it("fails with what onProgress throws, and deletes the media", async () => {
    const w = world();
    const thrown = new Error("synthetic progress failure");

    await expect(
      uploadMedia({
        ...fast,
        contentType: "image/png",
        fetch: w.storeFetch,
        file: bytesOf(10),
        onProgress: () => {
          throw thrown;
        },
        peal: w.peal,
      })
    ).rejects.toBe(thrown);

    expect(w.routes()).toContain("DELETE /api/v1/media/:id");
    expect(w.routes()).not.toContain("POST /api/v1/media/:id/complete");
  });

  it("gives api_error for a plan that does not cover the file, and deletes the media", async () => {
    const plans: Upload[] = [
      partsPlan([4, 4]),
      {
        completeBy: null,
        requests: [
          {
            byteSize: 10,
            partNumber: null,
            request: { ...putTo("http://store.test/x", {}), method: "GET" },
          },
        ],
      },
      partsPlan([5, 5], [1, 3]),
    ];

    const outcomes = await Promise.all(
      plans.map(async (upload) => {
        const w = world({
          create: () => json({ media: mediaOf({ status: "pending" }), upload }),
        });

        const error = await failureOf(
          uploadMedia({
            ...fast,
            contentType: "image/png",
            fetch: w.storeFetch,
            file: bytesOf(10),
            peal: w.peal,
          })
        );

        return {
          code: error.code,
          deleted: w.routes().includes("DELETE /api/v1/media/:id"),
          stored: w.store.length,
        };
      })
    );

    expect(outcomes).toStrictEqual(
      plans.map(() => ({ code: "api_error", deleted: true, stored: 0 }))
    );
  });
});

describe("uploadMedia's input type", () => {
  it("takes a value typed Buffer and one typed Uint8Array", () => {
    const fromBuffer: UploadMediaSource = readBuffer();
    const fromView: UploadMediaSource = readView();
    const file: UploadMediaOptions["file"] = fromBuffer;

    expect(
      [fromBuffer, fromView, file].every((value) => value instanceof Uint8Array)
    ).toBe(true);
  });
});
