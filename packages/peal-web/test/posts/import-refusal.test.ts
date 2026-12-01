import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { PostExists } from "peal-domain-publishing/Post/CreatePost.command";
import {
  EmptyPart,
  ScheduleInPast,
} from "peal-domain-publishing/Post/SchedulePost.command";
import { DuplicatePost } from "peal-domain-publishing/Post/SendPost.command";
import type { Verdict } from "peal-domain-publishing/Post/Verdict";
import { QueueHasNoRoom } from "peal-domain-publishing/Queue/QueueHasNoRoom.rejection";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { UnknownMedia } from "peal-domain-publishing/Rules/UnknownMedia.rejection";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import {
  cellWords,
  duplicateHours,
  importRefusalWords,
  unreadableWords,
} from "#posts/import-refusal.ts";

const at = DateTime.makeUnsafe("2026-11-09T11:00:00Z");
const account = SocialAccountId.make("c9");

const verdict = (more: Partial<Verdict> = {}): Verdict => ({
  awaitsApproval: false,
  duplicates: [],
  emptyParts: [],
  queue: null,
  repeats: false,
  sendable: false,
  status: null,
  time: null,
  unknownMedia: [],
  unknownSocialAccounts: [],
  violations: [],
  ...more,
});

describe(importRefusalWords, () => {
  it("says each problem the check found, in the order they are fixed", () => {
    expect(
      importRefusalWords({
        _tag: "Checked",
        verdict: verdict({
          duplicates: [
            { postId: PostId.make("post-1"), socialAccountId: account },
          ],
          emptyParts: [2],
          time: { _tag: "InPast", at },
          unknownSocialAccounts: [account],
        }),
      })
    ).toStrictEqual([
      { ids: "c9", key: "Posts.Import.refusal.unknownChannels" },
      { key: "Posts.Composer.errors.emptyPart" },
      { key: "Posts.Composer.errors.inPast" },
      { hours: duplicateHours, key: "Posts.Import.refusal.duplicate" },
    ]);
  });

  it("names a key that already made a post, and a channel named twice", () => {
    expect(
      importRefusalWords({
        _tag: "Checked",
        verdict: verdict({ repeats: true, status: "Finished" }),
      })
    ).toStrictEqual([
      { key: "Posts.Import.refusal.keyTaken" },
      { key: "Posts.Import.refusal.repeatedChannel" },
    ]);
  });

  it("gives the content's violations with the composer's words", () => {
    const violations = [
      {
        _tag: "empty" as const,
        platform: "mastodon" as const,
        socialAccountId: account,
      },
    ];

    expect(
      importRefusalWords({ _tag: "Checked", verdict: verdict({ violations }) })
    ).toStrictEqual([{ key: "Posts.Composer.errors.content", violations }]);
  });

  it("never says nothing of a row it refused", () => {
    expect(
      importRefusalWords({ _tag: "Checked", verdict: verdict() })
    ).toStrictEqual([{ key: "Posts.Composer.errors.generic" }]);
  });

  it("says a row repeats an earlier row of the file", () => {
    expect(
      importRefusalWords({ _tag: "RepeatsRow", earlier: 1 })
    ).toStrictEqual([{ key: "Posts.Import.refusal.duplicateInFile" }]);
  });

  it.each([
    [
      new DuplicatePost({
        postId: PostId.make("post-1"),
        socialAccountId: account,
      }),
      { hours: 23, key: "Posts.Import.refusal.duplicate" },
    ],
    [
      new UnknownMedia({
        assetIds: [MediaAssetId.make("m1"), MediaAssetId.make("m2")],
      }),
      { ids: "m1, m2", key: "Posts.Import.refusal.unknownMedia" },
    ],
    [
      new QueueHasNoRoom({ queueId: QueueId.make("queue-1"), reason: "full" }),
      { days: 366, key: "Posts.Composer.errors.queueNoRoom", reason: "full" },
    ],
    [
      new ScheduleInPast({ at, now: at }),
      { key: "Posts.Composer.errors.inPast" },
    ],
    [new EmptyPart({ part: 1 }), { key: "Posts.Composer.errors.emptyPart" }],
    [
      new PostExists({ postId: PostId.make("post-1") }),
      { key: "Posts.Import.refusal.keyTaken" },
    ],
  ] as const)(
    "words what the model refused a row for when it was sent: %o",
    (rejection, expected) => {
      expect(importRefusalWords({ _tag: "Rejected", rejection })).toStrictEqual(
        [expected]
      );
    }
  );
});

describe(unreadableWords, () => {
  it("names the column at fault, when there is one", () => {
    expect(unreadableWords("missingColumn", "at")).toStrictEqual({
      column: "at",
      key: "Posts.Import.unreadable.missingColumn",
      named: "yes",
    });
    expect(unreadableWords("strayQuote", null)).toStrictEqual({
      column: "",
      key: "Posts.Import.unreadable.strayQuote",
      named: "no",
    });
  });
});

describe(cellWords, () => {
  it("words a cell, or a row with the wrong number of cells", () => {
    expect(cellWords({ column: "at", problem: "invalid" })).toStrictEqual({
      column: "at",
      key: "Posts.Import.cell.invalid",
    });
    expect(cellWords({ expected: 3, found: 4 })).toStrictEqual({
      expected: 3,
      found: 4,
      key: "Posts.Import.cell.count",
    });
  });
});
