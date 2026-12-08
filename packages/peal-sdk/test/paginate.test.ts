import { describe, expect, it } from "vitest";

import {
  collectAll,
  createPeal,
  paginate,
  paginatePages,
} from "../src/index.ts";
import type { PageOf, PageQuery } from "../src/index.ts";

// An in-memory listing: each page a cursor names, and every query read.
const listing = (pages: Readonly<Record<string, PageOf<string>>>) => {
  const queries: PageQuery[] = [];

  const readPage = async (page: PageQuery) => {
    queries.push(page);
    const found = pages[page.cursor ?? "first"];

    if (found === undefined) {
      throw new Error(`no page at ${page.cursor ?? "first"}`);
    }

    return await Promise.resolve({ data: found });
  };

  return { queries, readPage };
};

// A listing whose second page fails.
const failingSecondPage = async (page: PageQuery) => {
  if (page.cursor === undefined) {
    return await Promise.resolve({ data: { items: ["a"], nextCursor: "c1" } });
  }

  throw new Error("the second page failed");
};

const collect = async (items: AsyncIterable<string>) => {
  const seen: string[] = [];

  for await (const item of items) {
    seen.push(item);
  }

  return seen;
};

describe("paginate", () => {
  it("ends at a page without nextCursor, instead of reading the first one again", async () => {
    const queries: PageQuery[] = [];

    // What a JavaScript caller may hand over: a listing that is not paged.
    const readPage = async (page: PageQuery) => {
      queries.push(page);

      if (queries.length > 2) {
        throw new Error("read the listing again");
      }

      const data: PageOf<string> = { items: ["a"], nextCursor: null };
      Reflect.deleteProperty(data, "nextCursor");

      return await Promise.resolve({ data });
    };

    expect(await collect(paginate(readPage))).toStrictEqual(["a"]);
    expect(queries).toStrictEqual([{}]);
  });

  it("reads every page in order, through an empty one, until the cursor is null", async () => {
    const { queries, readPage } = listing({
      first: { items: ["a", "b"], nextCursor: "c1" },
      c1: { items: [], nextCursor: "c2" },
      c2: { items: ["c"], nextCursor: null },
    });

    expect(await collect(paginate(readPage))).toStrictEqual(["a", "b", "c"]);
    expect(queries).toStrictEqual([{}, { cursor: "c1" }, { cursor: "c2" }]);
    expect(queries[0] !== undefined && "cursor" in queries[0]).toBe(false);
  });

  it("reads no further page after a break", async () => {
    const { queries, readPage } = listing({
      first: { items: ["a", "b"], nextCursor: "c1" },
      c1: { items: ["c"], nextCursor: null },
    });

    const seen: string[] = [];

    for await (const item of paginate(readPage)) {
      seen.push(item);

      if (seen.length === 1) {
        break;
      }
    }

    expect(seen).toStrictEqual(["a"]);
    expect(queries).toStrictEqual([{}]);
  });

  it("rejects the loop with a page's error, after the items before it", async () => {
    const seen: string[] = [];

    const loop = async () => {
      for await (const item of paginate(failingSecondPage)) {
        seen.push(item);
      }
    };

    await expect(loop()).rejects.toThrow("the second page failed");
    expect(seen).toStrictEqual(["a"]);
  });
});

// A reader that answers no page and no error.
const answersNothing = async () => await Promise.resolve({});

// A listing of `count` pages of two items each, and the number of reads.
const pagesOfTwo = (count: number) => {
  let reads = 0;

  const readPage = async (page: PageQuery) => {
    reads += 1;
    const index = page.cursor === undefined ? 0 : Number(page.cursor);

    return await Promise.resolve({
      data: {
        items: [`item ${index * 2}`, `item ${index * 2 + 1}`],
        nextCursor: index + 1 < count ? String(index + 1) : null,
      },
    });
  };

  return { readPage, reads: () => reads };
};

describe("paginate with a result that does not throw", () => {
  it("yields the first page, then rejects with the error object of the second", async () => {
    const failure = new Error("the second page failed");
    const seen: string[] = [];

    const readPage = async (page: PageQuery) =>
      await Promise.resolve(
        page.cursor === undefined
          ? {
              data: { items: ["a"], nextCursor: "c1" },
              error: undefined,
            }
          : { data: undefined, error: failure }
      );

    const loop = async () => {
      for await (const item of paginate(readPage)) {
        seen.push(item);
      }
    };

    await expect(loop()).rejects.toBe(failure);
    expect(seen).toStrictEqual(["a"]);
  });

  it("rejects with a TypeError when the reader answers neither data nor error", async () => {
    await expect(
      collectAll(paginate(answersNothing), { max: 5 })
    ).rejects.toThrow(TypeError);
  });

  it("rejects with an Error whose cause is an error value that is not one", async () => {
    const envelope = { code: "post_not_found" };

    const readPage = async () =>
      await Promise.resolve({ data: undefined, error: envelope });

    const collected = collectAll(paginate(readPage), { max: 5 });

    await expect(collected).rejects.toBeInstanceOf(Error);
    await expect(collected).rejects.toHaveProperty("cause", envelope);
  });
});

describe("paginatePages", () => {
  it("yields each page's items, cursor, whole body and response", async () => {
    const response = new Response(null, {
      headers: { "ratelimit-remaining": "41" },
    });

    const answers = {
      first: {
        data: {
          items: ["a", "b"],
          nextCursor: "c1",
          partialFailures: [{ socialAccountId: "synthetic" }],
        },
        response,
      },
      c1: { data: { items: ["c"], nextCursor: null, partialFailures: [] } },
    };

    const pages = await collectAll(
      paginatePages(
        async (page: PageQuery) =>
          await Promise.resolve(
            page.cursor === undefined ? answers.first : answers.c1
          )
      ),
      { max: 10 }
    );

    expect(pages.map((page) => page.items)).toStrictEqual([["a", "b"], ["c"]]);
    expect(pages.map((page) => page.nextCursor)).toStrictEqual(["c1", null]);
    expect(pages[0]?.data.partialFailures).toStrictEqual([
      { socialAccountId: "synthetic" },
    ]);
    expect(pages[0]?.response).toBe(response);
    expect(pages[1]?.response).toBeUndefined();
  });

  it("starts from a saved cursor", async () => {
    const { queries, readPage } = listing({
      c2: { items: ["c"], nextCursor: null },
    });

    expect(await collect(paginate(readPage, { cursor: "c2" }))).toStrictEqual([
      "c",
    ]);
    expect(queries).toStrictEqual([{ cursor: "c2" }]);

    const pages = await collectAll(paginatePages(readPage, { cursor: "c2" }), {
      max: 10,
    });

    expect(pages.map((page) => page.items)).toStrictEqual([["c"]]);
  });

  it("reads the next page after an empty page that has a cursor", async () => {
    const { queries, readPage } = listing({
      first: { items: [], nextCursor: "c1" },
      c1: { items: ["a"], nextCursor: null },
    });

    const pages = await collectAll(paginatePages(readPage), { max: 10 });

    expect(pages.map((page) => page.items)).toStrictEqual([[], ["a"]]);
    expect(queries).toStrictEqual([{}, { cursor: "c1" }]);
  });
});

describe("paginatePages and paginate, when stopped or stuck", () => {
  it("rejects when a page answers the cursor it was read with, instead of reading it forever", async () => {
    const { queries, readPage } = listing({
      first: { items: [], nextCursor: "same" },
      same: { items: [], nextCursor: "same" },
    });

    await expect(collectAll(paginate(readPage), { max: 10 })).rejects.toThrow(
      "same"
    );
    expect(queries).toHaveLength(2);
  });

  it("reads no page from a saved null cursor", async () => {
    const { queries, readPage } = listing({
      first: { items: ["a"], nextCursor: null },
    });

    expect(await collect(paginate(readPage, { cursor: null }))).toStrictEqual(
      []
    );
    expect(queries).toHaveLength(0);
  });

  it("reads no page after return(), for paginatePages and for paginate", async () => {
    const { queries, readPage } = listing({
      first: { items: ["a"], nextCursor: "c1" },
      c1: { items: ["b"], nextCursor: null },
    });

    const pages = paginatePages(readPage);
    await pages.next();
    await pages.return?.();

    const items = paginate(readPage);
    await items.next();
    await items.return?.();

    expect(await pages.next()).toStrictEqual({ done: true, value: undefined });
    expect(await items.next()).toStrictEqual({ done: true, value: undefined });
    expect(queries).toStrictEqual([{}, {}]);
  });
});

describe("collectAll", () => {
  it("stops at max without reading a further page", async () => {
    const pages = pagesOfTwo(5);

    expect(
      await collectAll(paginate(pages.readPage), { max: 3 })
    ).toStrictEqual(["item 0", "item 1", "item 2"]);
    expect(pages.reads()).toBe(2);
  });

  it("stops at a max that ends a page without reading the next page", async () => {
    const pages = pagesOfTwo(5);

    expect(await collectAll(paginate(pages.readPage), { max: 2 })).toHaveLength(
      2
    );
    expect(pages.reads()).toBe(1);
  });

  it("returns everything when the list is shorter than max", async () => {
    const pages = pagesOfTwo(2);

    expect(
      await collectAll(paginate(pages.readPage), { max: 100 })
    ).toStrictEqual(["item 0", "item 1", "item 2", "item 3"]);
    expect(pages.reads()).toBe(2);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "refuses max %p before reading anything",
    async (max) => {
      const pages = pagesOfTwo(2);

      await expect(
        collectAll(paginate(pages.readPage), { max })
      ).rejects.toThrow(RangeError);
      expect(pages.reads()).toBe(0);
    }
  );

  it("rejects with the source's error", async () => {
    await expect(
      collectAll(paginate(failingSecondPage), { max: 10 })
    ).rejects.toThrow("the second page failed");
  });
});

describe("paginate's typing over the generated client", () => {
  it("types the items of a generated list read without throwOnError", async () => {
    const fetch: typeof globalThis.fetch = Object.assign(
      async () =>
        await Promise.resolve(
          Response.json({ items: [{ id: "synthetic-post" }], nextCursor: null })
        ),
      { preconnect: globalThis.fetch.preconnect }
    );

    const peal = createPeal({ apiKey: "peal_synthetic_key", fetch });
    const ids: string[] = [];

    for await (const post of paginate(
      async (page) => await peal.posts.list({ query: { ...page, limit: 10 } })
    )) {
      const id: string = post.id;
      ids.push(id);
    }

    for await (const page of paginatePages(
      async (cursor) =>
        await peal.posts.list({ query: { ...cursor }, throwOnError: true })
    )) {
      const cursor: string | null = page.nextCursor;
      ids.push(...page.items.map((post) => post.id), String(cursor));
    }

    // A read whose answer is not a page does not compile.
    const notAPage = () =>
      paginate(
        // @ts-expect-error analytics.delta answers no `items`.
        async (page) => await peal.analytics.delta({ query: { ...page } })
      );

    expect(notAPage).toBeInstanceOf(Function);
    expect(ids).toStrictEqual(["synthetic-post", "synthetic-post", "null"]);
  });
});
