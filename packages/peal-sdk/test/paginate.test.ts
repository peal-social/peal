import { describe, expect, it } from "vitest";

import { paginate } from "../src/index.ts";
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
