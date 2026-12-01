// The posts' lists wait for this tab's own writes: the calendar the
// composer opens once a post is scheduled read the index before it held
// the post, and showed the week without it (the end-to-end run found it).
import { describe, expect, it } from "@effect/vitest";

import {
  keptWrites,
  waitingFor,
  withWrites,
  writtenOf,
} from "#publishing/written.ts";

describe("what a command's answer says it wrote", () => {
  it("is its stream and version, for an aggregate's command", () => {
    expect(
      writtenOf({
        events: [],
        reply: null,
        stream: "Post/p-1",
        version: 3,
      })
    ).toStrictEqual([{ stream: "Post/p-1", version: 3 }]);
  });

  it("is every stream a decision committed to", () => {
    expect(
      writtenOf({
        commits: [
          { stream: "Post/p-1", version: 2 },
          { stream: "PostTags/p-1", version: 1 },
        ],
        events: [],
        reply: null,
      })
    ).toStrictEqual([
      { stream: "Post/p-1", version: 2 },
      { stream: "PostTags/p-1", version: 1 },
    ]);
  });

  it("is nothing for an answer that names no stream", () => {
    expect(writtenOf(null)).toStrictEqual([]);
    expect(writtenOf({ reply: "ok" })).toStrictEqual([]);
  });
});

describe("the writes a workspace's lists wait for", () => {
  it("keep each stream's latest version, the newest last", () => {
    const kept = withWrites(
      [
        { stream: "Post/p-1", version: 1 },
        { stream: "Post/p-2", version: 1 },
      ],
      [{ stream: "Post/p-1", version: 2 }]
    );

    expect(kept).toStrictEqual([
      { stream: "Post/p-2", version: 1 },
      { stream: "Post/p-1", version: 2 },
    ]);
  });

  it("stay as they are for an older or the same write", () => {
    const kept = [{ stream: "Post/p-1", version: 2 }];

    expect(withWrites(kept, [{ stream: "Post/p-1", version: 1 }])).toBe(kept);
    expect(withWrites(kept, [{ stream: "Post/p-1", version: 2 }])).toBe(kept);
  });

  it("hold the last streams only", () => {
    const many = Array.from({ length: keptWrites + 5 }, (_, index) => ({
      stream: `Post/p-${String(index)}`,
      version: 1,
    }));

    const kept = withWrites([], many);

    expect(kept).toHaveLength(keptWrites);
    expect(kept.at(-1)).toStrictEqual({
      stream: `Post/p-${String(keptWrites + 4)}`,
      version: 1,
    });
  });

  it("are asked for as `atLeast`, and nothing is when there are none", () => {
    expect(waitingFor([])).toStrictEqual({});
    expect(waitingFor([{ stream: "Post/p-1", version: 1 }])).toStrictEqual({
      atLeast: [{ stream: "Post/p-1", version: 1 }],
    });
  });
});
