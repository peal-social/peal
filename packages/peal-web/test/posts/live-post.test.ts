import { describe, expect, it } from "@effect/vitest";
import { DateTime, Option } from "effect";
import {
  deletionWindowPassed,
  editStateOf,
  endedSince,
  isRemovedEverywhere,
  isRemoving,
  liveStateOf,
  partTextOn,
} from "#posts/live-post.ts";
import type { LivePostChange } from "#posts/live-post.ts";
import type { PostTarget } from "#posts/shapes.ts";
import { targetFixture } from "./fixtures.ts";

const at = DateTime.makeUnsafe("2026-06-15T08:00:00Z");

const target = (fields: Partial<PostTarget> = {}): PostTarget =>
  targetFixture("t1", "c1", {
    permalink: "https://social.example/@peal/1",
    publishedAt: at,
    status: "published",
    ...fields,
  });

const change = (
  id: string,
  status: LivePostChange["status"],
  code: string | null = null,
  kind: LivePostChange["kind"] = "unpublish",
): LivePostChange => ({
  code,
  id,
  kind,
  status,
  targetId: "t1",
});

const deletes = Option.some({ edit: false, unpublish: true });

describe("where a channel of a live post stands", () => {
  it("offers removal where the platform lets Peal delete", () => {
    expect(liveStateOf(target(), [], deletes)).toStrictEqual({
      _tag: "offered",
    });
  });

  it("says why not where it does not", () => {
    expect(
      liveStateOf(
        target(),
        [],
        Option.some({
          edit: false,
          unpublish: false,
          unpublishBlockedBy: "permission",
        }),
      ),
    ).toStrictEqual({ _tag: "blocked", by: "permission" });
  });

  it("follows a removal: pending, failed, then removed", () => {
    expect(liveStateOf(target(), [change("2", "pending")], deletes)).toStrictEqual({
      _tag: "removing",
    });
    expect(
      liveStateOf(
        target(),
        [change("1", "pending"), change("2", "failed", "unavailable")],
        deletes,
      ),
    ).toStrictEqual({ _tag: "failed", code: "unavailable" });
    expect(liveStateOf(target({ removedAt: at }), [change("2", "done")], deletes)).toStrictEqual({
      _tag: "removed",
    });
  });

  it("offers nothing on a channel the post is not live on", () => {
    expect(liveStateOf(target({ status: "failed" }), [], deletes)).toStrictEqual({ _tag: "none" });
    expect(isRemoving([change("1", "done")])).toBeFalsy();
  });
});

// The changes as a read of them answered them.
const read = (changes: readonly LivePostChange[]) => Option.some(changes);

// A time `hours` and `seconds` after the post went out.
const later = (hours: number, seconds = 0) =>
  new Date(Date.parse("2026-06-15T08:00:00Z") + hours * 3_600_000 + seconds * 1000);

describe("a post past its platform's deletion window", () => {
  it("is past it 48 hours after it went out on Telegram, and never elsewhere", () => {
    expect(deletionWindowPassed(target(), "telegram", later(48))).toBeFalsy();
    expect(deletionWindowPassed(target(), "telegram", later(48, 1))).toBeTruthy();
    expect(deletionWindowPassed(target(), "discord", later(480))).toBeFalsy();
  });

  it("counts from each live part's own time, the oldest deciding", () => {
    const thread = target({
      parts: {
        count: 2,
        live: [
          {
            index: 0,
            permalink: null,
            platformPostId: "t:1",
            publishedAt: at,
            round: 1,
          },
          {
            index: 1,
            permalink: null,
            platformPostId: "t:2",
            publishedAt: DateTime.makeUnsafe("2026-06-15T14:00:00Z"),
            round: 1,
          },
        ],
      },
      publishedAt: DateTime.makeUnsafe("2026-06-15T14:00:00Z"),
    });

    expect(deletionWindowPassed(thread, "telegram", later(48, 1))).toBeTruthy();
  });

  it("offers no removal then, and says to delete it on the platform", () => {
    expect(liveStateOf(target(), [], deletes, true)).toStrictEqual({
      _tag: "windowPassed",
    });
    expect(
      liveStateOf(target(), [change("2", "failed", "unavailable")], deletes, true),
    ).toStrictEqual({ _tag: "windowPassed" });
  });
});

describe("a change of the channel that ended since the page last read the changes", () => {
  it("is one that was pending and no longer is, whatever its kind", () => {
    const before = read([change("1", "pending", null, "edit")]);

    expect(endedSince(before, [change("1", "done", null, "edit")], "t1")).toBeTruthy();
    expect(endedSince(before, [change("1", "failed", "postGone", "edit")], "t1")).toBeTruthy();
    expect(endedSince(read([change("2", "pending")]), [change("2", "done")], "t1")).toBeTruthy();
  });

  it("is one that ended before the page ever saw it pending", () => {
    expect(endedSince(read([]), [change("1", "done")], "t1")).toBeTruthy();
  });

  it("is none while it is pending, before the first read, or on another channel", () => {
    expect(endedSince(read([change("1", "pending")]), [change("1", "pending")], "t1")).toBeFalsy();
    expect(endedSince(Option.none(), [change("1", "done")], "t1")).toBeFalsy();
    expect(endedSince(read([change("1", "done")]), [change("1", "done")], "t1")).toBeFalsy();
    expect(endedSince(read([]), [change("1", "done")], "t2")).toBeFalsy();
  });
});

const post = (targets: readonly PostTarget[]) => ({ targets });

describe("a post removed everywhere", () => {
  it("is one removed from every channel it went live on", () => {
    expect(
      isRemovedEverywhere(post([target({ removedAt: at }), target({ status: "failed" })])),
    ).toBeTruthy();
    expect(isRemovedEverywhere(post([target({ removedAt: at }), target()]))).toBeFalsy();
    expect(isRemovedEverywhere(post([target({ status: "failed" })]))).toBeFalsy();
  });
});

const edits = Option.some({ edit: true, unpublish: true });

describe("where an edit of a channel of a live post stands", () => {
  it("offers an edit where the platform lets Peal edit", () => {
    expect(editStateOf(target(), [], edits)).toStrictEqual({
      _tag: "offered",
    });
    expect(
      editStateOf(
        target(),
        [],
        Option.some({
          edit: false,
          editBlockedBy: "unverified",
          unpublish: true,
        }),
      ),
    ).toStrictEqual({ _tag: "blocked", by: "unverified" });
  });

  it("follows an edit: pending, failed, then offered again", () => {
    expect(editStateOf(target(), [change("2", "pending", null, "edit")], edits)).toStrictEqual({
      _tag: "editing",
    });
    expect(editStateOf(target(), [change("2", "failed", "postGone", "edit")], edits)).toStrictEqual(
      { _tag: "failed", code: "postGone" },
    );
    expect(editStateOf(target(), [change("2", "done", null, "edit")], edits)).toStrictEqual({
      _tag: "offered",
    });
  });

  it("waits while any change is pending, and offers nothing once removed", () => {
    expect(editStateOf(target(), [change("2", "pending")], edits)).toStrictEqual({ _tag: "busy" });
    expect(editStateOf(target({ removedAt: at }), [], edits)).toStrictEqual({
      _tag: "none",
    });
    expect(editStateOf(target({ status: "failed" }), [], edits)).toStrictEqual({
      _tag: "none",
    });
  });

  it("keeps the removal's own state apart from an edit's", () => {
    expect(liveStateOf(target(), [change("2", "pending", null, "edit")], deletes)).toStrictEqual({
      _tag: "editing",
    });
    expect(liveStateOf(target(), [change("2", "pending", null, "pin")], deletes)).toStrictEqual({
      _tag: "editing",
    });
    expect(editStateOf(target(), [change("2", "pending", null, "metadata")], edits)).toStrictEqual({
      _tag: "busy",
    });
    // A failed edit leaves removal offered.
    expect(liveStateOf(target(), [change("2", "failed", "x", "edit")], deletes)).toStrictEqual({
      _tag: "offered",
    });
  });
});

describe("a part's text on a channel", () => {
  const content = {
    followUps: [
      {
        delaySeconds: 0,
        media: [],
        overrides: [{ channelId: "c1", text: "Second, there" }],
        text: "Second",
      },
    ],
    media: [],
    overrides: [],
    text: "First",
  };

  it("is its override there, or its own", () => {
    expect(partTextOn(content, 0, "c1")).toBe("First");
    expect(partTextOn(content, 1, "c1")).toBe("Second, there");
    expect(partTextOn(content, 1, "c2")).toBe("Second");
    expect(partTextOn(content, 2, "c1")).toBe("");
  });
});
