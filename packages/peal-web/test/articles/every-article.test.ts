import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";

import { everyArticle } from "#articles/api.ts";

interface Page {
  readonly entries: readonly { readonly id: string }[];
  readonly cursor: string | null;
}

// A blog reads every page of its website's articles, and the blogs'
// list every page of the workspace's.
describe("the workspace's articles", () => {
  it.effect("are read page after page, every one of them", () =>
    Effect.gen(function* paged() {
      const asked: (string | undefined)[] = [];

      const pages = new Map<string | undefined, Page>([
        [undefined, { cursor: "a", entries: [{ id: "first" }] }],
        ["a", { cursor: null, entries: [{ id: "second" }] }],
      ]);

      const all = yield* everyArticle((cursor) => {
        asked.push(cursor);

        return Effect.succeed(
          pages.get(cursor) ?? { cursor: null, entries: [] }
        );
      });

      assert.deepStrictEqual(
        all.items.map(({ id }) => id),
        ["first", "second"]
      );
      assert.deepStrictEqual(asked, [undefined, "a"]);
    })
  );
});
