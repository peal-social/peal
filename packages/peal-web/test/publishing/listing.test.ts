import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { Written } from "peal-domain-publishing/Post/PostState";
import { QueueId, SlotId } from "peal-domain-publishing/Queue/Slot.id";
import { Month } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import {
  decisionOf,
  isRemovedEverywhere,
  everyPlaced,
  isPlaced,
  listPageKey,
  pageOfKey,
  spanKey,
  spanOfKey,
  listedPostOf,
} from "#publishing/listing.ts";

const at = DateTime.makeUnsafe("2026-12-03T09:00:00Z");
const schedule = { at, timeZone: TimeZone.make("Europe/Paris") };

const row = (changes: Partial<PostRow> = {}): PostRow => ({
  createdAt: at,
  postId: PostId.make("p1"),
  result: null,
  scheduledAt: at,
  status: "scheduled",
  workspaceId: WorkspaceId.make("ws"),
  socialAccountIds: [],
  tagIds: [],
  queueId: null,
  ...changes,
});

const written = (status: Written["status"]): Written => ({
  _tag: "Created",
  approvedSubject: null,
  authorId: null,
  content: { parts: [{ delaySeconds: 0, media: [], text: "Launch day" }] },
  requests: 1,
  revision: 1,
  status,
  targets: [
    {
      calls: [],
      dueAt: null,
      liveParts: [],
      round: 1,
      socialAccountId: SocialAccountId.make("x"),
      status: { _tag: "Pending" },
      targetId: PostTargetId.make("t1"),
    },
  ],
  workspaceId: WorkspaceId.make("ws"),
});

describe(listedPostOf, () => {
  it("lists a post with its tags, and the queue whose time it holds", () => {
    const [post] = listedPostOf(
      row(),
      written({
        _tag: "Scheduled",
        month: Month.make("2026-12"),
        schedule,
        slot: SlotId.make("queue-1@2026-12-03T09:00:00.000Z"),
      }),
      ["tag-1"]
    );

    expect([
      post?.status,
      post?.queueId,
      post?.tagIds,
      post?.content.text,
      post?.schedule?.timeZone,
    ]).toStrictEqual([
      "scheduled",
      "queue-1",
      ["tag-1"],
      "Launch day",
      "Europe/Paris",
    ]);
  });

  it("leaves out a post that could not be read", () => {
    expect(listedPostOf(row(), null, [])).toStrictEqual([]);
  });
});

describe(decisionOf, () => {
  it("names the request and what was read, only while the post waits", () => {
    const [waiting] = listedPostOf(
      row({ status: "pendingApproval" }),
      written({
        _tag: "PendingApproval",
        asker: "person",
        month: Month.make("2026-12"),
        requestId: RequestId.make("p1/approval/1"),
        requestedBy: UserId.make("user-1"),
        schedule,
        slot: null,
        subjectHash: "5a",
      }),
      []
    );

    const [draft] = listedPostOf(
      row({ status: "draft" }),
      written({ _tag: "Draft" }),
      []
    );

    expect([
      waiting === undefined ? null : decisionOf(waiting),
      draft === undefined ? null : decisionOf(draft),
    ]).toStrictEqual([
      { requestId: RequestId.make("p1/approval/1"), subjectHash: "5a" },
      null,
    ]);
  });
});

describe(isPlaced, () => {
  it("places a post with a time on the calendar, never a draft", () => {
    expect([
      isPlaced(row()),
      isPlaced(row({ status: "draft" })),
      isPlaced(row({ scheduledAt: null })),
    ]).toStrictEqual([true, false, false]);
  });
});

describe(everyPlaced, () => {
  it("places every post with a time, in the calendar's words, never a cancelled one", () => {
    expect(
      everyPlaced([
        row({ queueId: QueueId.make("q1"), status: "pendingApproval" }),
        row({ status: "cancelled" }),
        row({ status: "draft" }),
      ])
    ).toStrictEqual([
      { at, post: { id: "p1", queueId: "q1", status: "awaitingApproval" } },
    ]);
  });
});

describe(spanKey, () => {
  it("names the span and the filter the model is asked for, and reads back", () => {
    const to = DateTime.add(at, { days: 7 });
    const filter = { channelIds: ["c1", "c2"], queueIds: [], tagIds: ["t1"] };

    expect(spanOfKey(spanKey("ws", at, to, filter))).toStrictEqual({
      filter,
      from: DateTime.toEpochMillis(at),
      to: DateTime.toEpochMillis(to),
      workspaceId: "ws",
    });
  });
});

describe(listPageKey, () => {
  it("names a page by its workspace, its filters and its cursor, and reads back", () => {
    const filters = {
      channelId: "c1",
      status: "finished" as const,
      outcome: "failed" as const,
    };

    expect(pageOfKey(listPageKey("ws", filters, "cursor-1"))).toStrictEqual({
      after: "cursor-1",
      filters,
      workspaceId: "ws",
    });
    expect(pageOfKey(listPageKey("ws", {}, null))).toStrictEqual({
      after: null,
      filters: {},
      workspaceId: "ws",
    });
  });
});

describe(isRemovedEverywhere, () => {
  it("dims a post removed from every platform it went out on", () => {
    const live = { removedAt: null, status: "published" as const };

    expect([
      isRemovedEverywhere({ targets: [] }),
      isRemovedEverywhere({ targets: [live] }),
      isRemovedEverywhere({ targets: [{ ...live, removedAt: at }] }),
    ]).toStrictEqual([false, false, true]);
  });
});
