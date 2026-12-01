import { describe, expect, it } from "@effect/vitest";

import { commentTargetOf } from "#inbox/comment-target.ts";
import { choiceOnDraft, replyChoice } from "#inbox/composer-choice.ts";

import { commentOf } from "./fixtures.ts";

// Oldest first, as the thread's page lays them out.
const answered = commentOf("c1", { answered: true });
const waiting = commentOf("c2");
const later = commentOf("c3");
const latest = commentOf("c4", { archived: true });

describe("whom the comment composer answers", () => {
  it("answers the oldest comment still waiting until the member chooses one", () => {
    expect([
      commentTargetOf([answered, waiting, later, latest], null),
      commentTargetOf([answered, waiting, later], replyChoice(later.commentId)),
    ]).toStrictEqual([waiting, later]);
  });

  it("answers the latest still shown when none waits, and nothing without comments", () => {
    const gone = commentOf("c5", { shown: false, text: "" });

    expect([
      commentTargetOf([answered, latest, gone], null),
      commentTargetOf([gone], null),
      commentTargetOf([], null),
    ]).toStrictEqual([latest, undefined, undefined]);
  });

  it("leaves a chosen comment the platform deleted before the member wrote", () => {
    const gone = { ...later, shown: false };

    expect(
      commentTargetOf([answered, waiting, gone], replyChoice(later.commentId))
    ).toBe(waiting);
  });

  it("keeps a draft on its comment once the member writes, whatever a refresh answers", () => {
    const choice = choiceOnDraft(null, waiting.commentId, "Thanks");
    const reread = [answered, { ...waiting, answered: true }, later];
    const deleted = [answered, { ...waiting, shown: false }, later];

    expect([
      commentTargetOf(reread, choice)?.commentId,
      commentTargetOf(deleted, choice)?.commentId,
    ]).toStrictEqual([waiting.commentId, waiting.commentId]);
  });

  it("moves on to the next comment waiting once the draft is sent or emptied", () => {
    const reread = [answered, { ...waiting, archived: true }, later];

    const emptied = choiceOnDraft(
      choiceOnDraft(null, waiting.commentId, "T"),
      waiting.commentId,
      ""
    );

    expect([
      commentTargetOf(reread, null)?.commentId,
      commentTargetOf(reread, emptied)?.commentId,
    ]).toStrictEqual([later.commentId, later.commentId]);
  });
});
