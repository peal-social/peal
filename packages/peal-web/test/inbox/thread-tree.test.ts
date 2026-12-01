import { describe, expect, it } from "@effect/vitest";
import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";

import {
  nestComments,
  oldestFirst,
  pendingReplyOf,
  stateOf,
} from "#inbox/thread-tree.ts";

import { at, commentOf, replyOf, threadId } from "./fixtures.ts";

// A comment answering the platform's comment `parentId`.
const comment = (id: string, parentId: string | null) =>
  commentOf(id, { parentId, text: id });

const nested = (comments: readonly CommentRow[]) =>
  nestComments(threadId, comments).map(({ answers, comment: { text } }) => [
    text,
    answers.map((answer) => answer.text),
  ]);

describe(nestComments, () => {
  it("puts each comment under the one it answers, oldest first", () => {
    expect(
      nested([
        comment("a", null),
        comment("b", null),
        comment("a1", "a"),
        comment("b1", "b"),
        comment("a2", "a"),
      ])
    ).toStrictEqual([
      ["a", ["a1", "a2"]],
      ["b", ["b1"]],
    ]);
  });

  it("puts an answer to an answer under the same comment, after it", () => {
    expect(
      nested([comment("a", null), comment("a1", "a"), comment("a11", "a1")])
    ).toStrictEqual([["a", ["a1", "a11"]]]);
  });

  it("lets a comment whose parent the page does not hold stand on its own", () => {
    expect(nested([comment("x", "elsewhere")])).toStrictEqual([["x", []]]);
  });

  it("never loops on parents that lead back to themselves", () => {
    expect(nested([comment("p", "q"), comment("q", "p")])).toStrictEqual([
      ["p", []],
      ["q", []],
    ]);
  });
});

describe(oldestFirst, () => {
  it("turns the pages, newest first, into one list oldest first, each comment once", () => {
    const [newest, middle, oldest] = [
      comment("n", null),
      comment("m", null),
      comment("o", null),
    ];

    expect(
      oldestFirst([
        [newest, middle],
        [middle, oldest],
      ]).map(({ text }) => text)
    ).toStrictEqual(["o", "m", "n"]);
  });
});

describe(stateOf, () => {
  it("names where a comment stands: gone, set aside, answered or waiting", () => {
    expect([
      stateOf(commentOf("a", { shown: false })),
      stateOf(commentOf("b", { expired: true })),
      stateOf(commentOf("c", { answered: true, archived: true })),
      stateOf(commentOf("d", { answered: true })),
      stateOf(commentOf("e")),
    ]).toStrictEqual(["deleted", "deleted", "archived", "answered", "new"]);
  });
});

describe(pendingReplyOf, () => {
  it("names the reply that keeps another from starting: on its way, or in doubt", () => {
    const when = at("2026-11-10T09:00:00Z");

    expect([
      pendingReplyOf([]),
      pendingReplyOf([
        replyOf({ _tag: "Failed", at: when, reason: "refused" }),
        replyOf({ _tag: "Pending", attemptedAt: null }),
      ]),
      pendingReplyOf([
        replyOf({ _tag: "Unconfirmed", at: when, reason: "noResponse" }),
      ]),
      pendingReplyOf([
        replyOf({
          _tag: "Sent",
          at: when,
          permalink: null,
          platformReplyId: "1",
        }),
      ]),
    ]).toStrictEqual([null, "sending", "unconfirmed", null]);
  });
});
