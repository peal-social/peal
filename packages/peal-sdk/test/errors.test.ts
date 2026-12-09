import { format, inspect } from "node:util";

import { describe, expect, it } from "vitest";

import {
  createPeal,
  PealApiError,
  PealConnectionError,
  PealError,
} from "../src/index.ts";
import type { Peal } from "../src/index.ts";

// What a failed call gives back: a `PealApiError` for an error answer, on
// the `{ error }` path and thrown with `throwOnError` alike.

const apiKey = "peal_synthetic_secret_key";

// A fetch that answers each call from a script and records what it is sent.
const scripted = (answer: () => Response) => {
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

const pealAnswering = (answer: () => Response): Peal =>
  createPeal({ apiKey, fetch: scripted(answer).fetch });

const notFound = {
  _tag: "PostNotFound",
  code: "post_not_found",
  message: "No post of the workspace has this id.",
  postId: "p_1",
  requestId: "req_synthetic",
};

const tag = { colour: "teal", name: "synthetic" } as const;

describe("an error answer", () => {
  it("is a PealApiError carrying every field of the envelope", async () => {
    const peal = pealAnswering(() => Response.json(notFound, { status: 404 }));

    const { error } = await peal.posts.get({ path: { postId: "p_1" } });

    expect(error).toBeInstanceOf(PealApiError);
    expect(error).toBeInstanceOf(PealError);
    expect(error).toBeInstanceOf(Error);

    if (!(error instanceof PealApiError)) {
      throw new TypeError("expected a PealApiError");
    }

    expect(error.name).toBe("PealApiError");
    expect(error.message).toBe(notFound.message);
    expect(error.httpStatus).toBe(404);
    expect(error).toMatchObject({
      _tag: "PostNotFound",
      code: "post_not_found",
      postId: "p_1",
      requestId: "req_synthetic",
    });
    // The message is the Error's own; every other field is listed.
    expect(new Set(Object.keys(error))).toStrictEqual(
      new Set(["_tag", "code", "postId", "requestId", "httpStatus"])
    );
    expect(error.response.status).toBe(404);
    expect(error.request?.url).toContain("/api/v1/posts/p_1");
  });

  it("does not print the API key when logged", async () => {
    const peal = pealAnswering(() => Response.json(notFound, { status: 404 }));

    const { error } = await peal.posts.get({ path: { postId: "p_1" } });

    expect(inspect(error)).not.toContain(apiKey);
    expect(inspect(error, { showHidden: true })).not.toContain(apiKey);
    expect(format("%o", error)).not.toContain(apiKey);
    expect(JSON.stringify(error)).not.toContain(apiKey);
    expect(
      error instanceof PealApiError &&
        error.request?.headers.get("authorization")
    ).toBe(`Bearer ${apiKey}`);
  });

  it("keeps a body key named after an inherited method out of the error's own fields", async () => {
    const body =
      '{"_tag":"Odd","code":"odd","message":"Odd","toString":"ts","valueOf":"v","hasOwnProperty":"h"}';

    const peal = pealAnswering(
      () =>
        new Response(body, {
          headers: { "content-type": "application/json" },
          status: 502,
        })
    );

    const { error } = await peal.tags.create({ body: tag });

    if (!(error instanceof PealApiError)) {
      throw new TypeError("expected a PealApiError");
    }

    expect(String(error)).toBe("PealApiError: Odd");
    expect(Object.hasOwn(error, "toString")).toBe(false);
    expect(JSON.stringify(error.body)).toContain('"toString":"ts"');
  });

  it("is thrown as the same kind of object with throwOnError, with the request and its key", async () => {
    const peal = pealAnswering(() => Response.json(notFound, { status: 404 }));

    let thrown: unknown;

    try {
      await peal.tags.create({ body: tag, throwOnError: true });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(PealApiError);

    if (!(thrown instanceof PealApiError)) {
      throw new TypeError("expected a PealApiError");
    }

    expect(thrown.httpStatus).toBe(404);
    expect(thrown.request?.headers.get("idempotency-key")).toMatch(
      /^[\da-f-]{36}$/u
    );
  });

  it("keeps an envelope's own status beside the HTTP status", async () => {
    const peal = pealAnswering(() =>
      Response.json(
        {
          _tag: "UploadNotPending",
          code: "upload_not_pending",
          message: "The file is not waiting for its bytes.",
          requestId: "req_synthetic",
          status: "ready",
        },
        { status: 409 }
      )
    );

    const { error } = await peal.tags.create({ body: tag });

    expect(error).toMatchObject({ httpStatus: 409, status: "ready" });
  });

  it("reads an envelope field named name from body, and keeps the class name", async () => {
    const envelope = {
      _tag: "NameInUse",
      code: "name_in_use",
      message: "Another tag has this name.",
      name: "Summer",
      requestId: "req_synthetic",
    };

    const peal = pealAnswering(() => Response.json(envelope, { status: 409 }));

    const { error } = await peal.tags.create({ body: tag });

    if (!(error instanceof PealApiError)) {
      throw new TypeError("expected a PealApiError");
    }

    expect(error.name).toBe("PealApiError");
    expect(error.code).toBe("name_in_use");
    expect(error.body).toStrictEqual(envelope);
    expect(error.body?.name).toBe("Summer");
    expect(Object.keys(error)).not.toContain("body");
  });

  it("names a 503 with no body service_unavailable, with the request id from its header", async () => {
    const peal = pealAnswering(
      () =>
        new Response(null, {
          headers: { "x-request-id": "req_from_header" },
          status: 503,
        })
    );

    const { error } = await peal.tags.create({ body: tag });

    if (!(error instanceof PealApiError)) {
      throw new TypeError("expected a PealApiError");
    }

    expect(error._tag).toBe("ServiceUnavailable");
    expect(error.code).toBe("service_unavailable");
    expect(error.requestId).toBe("req_from_header");
    expect(error.httpStatus).toBe(503);
    expect(error.body).toBeUndefined();
  });

  it("names any other answer without an envelope http_<status>, with its text", async () => {
    const peal = pealAnswering(
      () => new Response("Bad gateway", { status: 502 })
    );

    const { error } = await peal.tags.create({ body: tag });

    if (!(error instanceof PealApiError)) {
      throw new TypeError("expected a PealApiError");
    }

    expect(error._tag).toBe("HttpError");
    expect(error.code).toBe("http_502");
    expect(error.text).toBe("Bad gateway");
    expect(error.message).toBe("HTTP 502");
  });

  it("never lets a body key set the prototype, the request or the message source", async () => {
    const body =
      '{"_tag":"Odd","code":"odd","message":"From the envelope","__proto__":{"polluted":true},"constructor":"x","request":"y","httpStatus":1}';

    const peal = pealAnswering(
      () =>
        new Response(body, {
          headers: { "content-type": "application/json" },
          status: 400,
        })
    );

    const { error } = await peal.tags.create({ body: tag });

    if (!(error instanceof PealApiError)) {
      throw new TypeError("expected a PealApiError");
    }

    expect(Object.getPrototypeOf(error)).toBe(PealApiError.prototype);
    expect("polluted" in error).toBe(false);
    expect(error.request).toBeInstanceOf(Request);
    expect(error.httpStatus).toBe(400);
    expect(error.message).toBe("From the envelope");
    expect(Object.hasOwn(error, "constructor")).toBe(false);
  });

  it("gives a 2xx body that is not JSON back as its SyntaxError", async () => {
    const peal = pealAnswering(
      () =>
        new Response("{not json", {
          headers: { "content-type": "application/json" },
          status: 200,
        })
    );

    const { error } = await peal.workspace.get();

    expect(error).toBeInstanceOf(SyntaxError);
  });
});

// Compile-time checks, held by `peal-sdk:typecheck`: each function must
// compile as written.

/** A test of `code` still narrows on the operation's codes. */
export const codeOf = async (peal: Peal): Promise<string> => {
  const { error } = await peal.tags.create({ body: tag });

  if (error === undefined) {
    return "none";
  }

  if (error.code === "name_in_use") {
    return error._tag satisfies "NameInUse";
  }

  return error.code ?? "unknown";
};

/** `instanceof` narrows the `{ error }` of a call and a caught value. */
export const detailsOf = async (peal: Peal): Promise<number | undefined> => {
  const { error } = await peal.tags.create({ body: tag });

  if (error instanceof PealConnectionError) {
    return error.cause === undefined ? 0 : 1;
  }

  if (error instanceof PealApiError) {
    return error.httpStatus satisfies number;
  }

  try {
    await peal.tags.create({ body: tag, throwOnError: true });
  } catch (error_) {
    if (error_ instanceof PealApiError) {
      return error_.httpStatus satisfies number;
    }
  }

  return undefined;
};
