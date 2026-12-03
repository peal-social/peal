import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SocialAccountGone } from "../src/SocialAccount/ForgetSocialAccount.command.ts";
import { ThreadReleased } from "../src/SocialAccount/ReleaseThread.command.ts";
import { ThreadAdded } from "../src/SocialAccount/ThreadAdded.event.ts";
import { windowEndOf } from "../src/Thread/Cadence.ts";
import { Due } from "../src/Thread/Due.query.ts";
import { EndThread } from "../src/Thread/EndThread.command.ts";
import { CommentsExpired } from "../src/Thread/ExpireComments.command.ts";
import { FollowThread, ThreadFollowed } from "../src/Thread/FollowThread.command.ts";
import { ReadPutOff, RecordRead, ThreadRead } from "../src/Thread/RecordRead.command.ts";
import { ThreadEnded } from "../src/Thread/ThreadEnded.event.ts";
import { WorkspaceErased } from "../src/Workspace/EraseWorkspace.command.ts";
import { SocialAccountAdded } from "../src/Workspace/SocialAccountAdded.event.ts";
import {
  socialAccount,
  at,
  c1,
  c2,
  c3,
  fact,
  followed,
  makeStory,
  mastodon,
  otherWs,
  postId,
  published,
  thread,
  threadId,
  workspace,
  ws,
} from "./fixtures.ts";

const { story } = makeStory();

const follow = (workspaceId = ws) =>
  FollowThread.make({
    threadId,
    workspaceId,
    socialAccountId: mastodon,
    postId,
    platformPostId: "status-post-1",
    platform: "mastodon",
    publishedAt: at(published),
  });

const threadFollowed = (nextReadAt = published) =>
  ThreadFollowed.make({
    workspaceId: ws,
    socialAccountId: mastodon,
    postId,
    platformPostId: "status-post-1",
    platform: "mastodon",
    publishedAt: at(published),
    windowEndsAt: windowEndOf(at(published)),
    nextReadAt: at(nextReadAt),
  });

const read = (seen: ReadonlyArray<typeof c1>, complete = true, refreshBy: string | null = null) =>
  RecordRead.make({
    threadId,
    result: { _tag: "Read", complete, seen, refreshBy: refreshBy === null ? null : at(refreshBy) },
  });

describe("following a post's comments", () => {
  it.effect(
    "a post that went live is followed: its social account and workspace learn of it, and it is due at once",
    () =>
      story(
        Story.clock(published),
        Story.when(follow()),
        Story.replied({ followed: true }),
        Story.then(thread, threadFollowed()),
        Story.then(
          socialAccount,
          ThreadAdded.make({ threadId, workspaceId: ws, platform: "mastodon" }),
        ),
        Story.then(workspace, SocialAccountAdded.make({ socialAccountId: mastodon })),
        Story.query(Due, { before: at(published), limit: 10 }, (rows) =>
          expect(rows.map((row) => [row.threadId, row.socialAccountId])).toEqual([
            [threadId, mastodon],
          ]),
        ),
      ),
  );

  it.effect("followed again, nothing changes", () =>
    story(
      Story.clock(published),
      ...followed(),
      Story.when(follow()),
      Story.replied({ followed: true }),
      Story.then(thread),
      Story.then(socialAccount),
      Story.then(workspace),
    ),
  );

  it.effect("a post past its window is not followed", () =>
    story(
      Story.clock("2026-12-30T12:00:00Z"),
      Story.when(follow()),
      Story.replied({ followed: false }),
      Story.then(thread),
    ),
  );

  it.effect("a social account that left is never followed again", () =>
    story(
      Story.clock(published),
      Story.given(
        socialAccount,
        SocialAccountGone.make({ platform: null, threads: [], automations: [] }),
      ),
      Story.when(follow()),
      Story.replied({ followed: false }),
      Story.then(thread),
      Story.then(workspace),
    ),
  );

  it.effect("an erased workspace follows nothing again", () =>
    story(
      Story.clock(published),
      Story.given(workspace, WorkspaceErased.make({ socialAccounts: [], automations: [] })),
      Story.when(follow()),
      Story.replied({ followed: false }),
      Story.then(thread),
      Story.then(socialAccount),
    ),
  );

  it.effect("a social account another workspace follows is not followed for this one", () =>
    story(
      Story.clock(published),
      ...followed(),
      Story.when(
        FollowThread.make({
          threadId: "target-9" as typeof threadId,
          workspaceId: otherWs,
          socialAccountId: mastodon,
          postId,
          platformPostId: "status-post-1",
          platform: "mastodon",
          publishedAt: at(published),
        }),
      ),
      Story.replied({ followed: false }),
      Story.then(socialAccount),
    ),
  );
});

describe("reading a thread", () => {
  it.effect(
    "a read records the comments it saw for the first time, and the next read follows the cadence",
    () =>
      story(
        Story.clock(published),
        ...followed(),
        Story.advance("10 minutes"),
        Story.when(read([c1, c2])),
        Story.replied({ kept: true }),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1, c2],
            nextReadAt: at("2026-11-30T12:20:00Z"),
            refreshBy: null,
          }),
        ),
        Story.advance("2 days"),
        Story.when(read([c2, c3, c3])),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c3],
            nextReadAt: at("2026-12-02T13:10:00Z"),
            refreshBy: null,
          }),
        ),
        Story.advance("7 days"),
        Story.when(read([])),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [],
            nextReadAt: at("2026-12-09T18:10:00Z"),
            refreshBy: null,
          }),
        ),
        Story.query(Due, { before: at("2026-12-09T18:10:00Z"), limit: 10 }, (rows) =>
          expect(rows.map((row) => row.threadId)).toEqual([threadId]),
        ),
        Story.query(Due, { before: at("2026-12-09T18:09:00Z"), limit: 10 }, (rows) =>
          expect(rows).toEqual([]),
        ),
      ),
  );

  it.effect(
    "a complete read moves the platform's bound; an incomplete one sets it only where none was",
    () =>
      story(
        Story.clock(published),
        ...followed("youtube"),
        Story.when(read([c1], false, "2026-12-29T12:00:00Z")),
        Story.then(
          thread,
          ThreadRead.make({
            complete: false,
            received: [c1],
            nextReadAt: at("2026-11-30T12:10:00Z"),
            refreshBy: at("2026-12-29T12:00:00Z"),
          }),
        ),
        Story.advance("1 hour"),
        Story.when(read([c1], false, "2026-12-29T13:00:00Z")),
        Story.then(
          thread,
          ThreadRead.make({
            complete: false,
            received: [],
            nextReadAt: at("2026-11-30T13:10:00Z"),
            refreshBy: at("2026-12-29T12:00:00Z"),
          }),
        ),
        Story.when(read([c1], true, "2026-12-29T13:00:00Z")),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [],
            nextReadAt: at("2026-11-30T13:10:00Z"),
            refreshBy: at("2026-12-29T13:00:00Z"),
          }),
        ),
      ),
  );

  it.effect("a read the platform put off is due again in half an hour", () =>
    story(
      Story.clock(published),
      ...followed(),
      Story.when(RecordRead.make({ threadId, result: { _tag: "PutOff" } })),
      Story.replied({ kept: true }),
      Story.then(thread, ReadPutOff.make({ nextReadAt: at("2026-11-30T12:30:00Z") })),
    ),
  );

  it.effect(
    "a post the platform no longer has ends the thread, and a read after that is not kept",
    () =>
      story(
        Story.clock(published),
        ...followed(),
        Story.when(RecordRead.make({ threadId, result: { _tag: "Missing" } })),
        Story.then(thread, ThreadEnded.make({ reason: "missing" })),
        Story.when(read([c1])),
        Story.replied({ kept: false }),
        Story.then(thread),
        Story.query(Due, { before: at("2027-01-01T00:00:00Z"), limit: 10 }, (rows) =>
          expect(rows).toEqual([]),
        ),
      ),
  );

  it.effect("a platform this server does not read ends the thread for good", () =>
    story(
      Story.clock(published),
      ...followed(),
      Story.when(RecordRead.make({ threadId, result: { _tag: "Unsupported" } })),
      Story.then(thread, ThreadEnded.make({ reason: "unsupported" })),
    ),
  );

  it.effect(
    "a post Peal removed from its platform ends the thread, which keeps its comments 30 days",
    () =>
      story(
        Story.clock(published),
        ...followed(),
        Story.when(EndThread.make({ threadId, reason: "removed" })),
        Story.then(thread, ThreadEnded.make({ reason: "removed" })),
        Story.when(EndThread.make({ threadId, reason: "removed" })),
        Story.then(thread),
      ),
  );
});

describe("a thread's clock", () => {
  it.effect(
    "its window closes 30 days after the post went live; 30 days later it is removed with its comments",
    () => {
      const { story, rows } = makeStory([fact(c1, "Nice post"), fact(c2, "Where is this?")]);
      return story(
        Story.clock(published),
        Story.when(follow()),
        Story.then(thread, threadFollowed()),
        Story.then(
          socialAccount,
          ThreadAdded.make({ threadId, workspaceId: ws, platform: "mastodon" }),
        ),
        Story.then(workspace, SocialAccountAdded.make({ socialAccountId: mastodon })),
        Story.when(read([c1, c2])),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1, c2],
            nextReadAt: at("2026-11-30T12:10:00Z"),
            refreshBy: null,
          }),
        ),
        Story.clock("2026-12-30T11:59:00Z"),
        Story.then(thread),
        Story.clock("2026-12-30T12:00:00Z"),
        Story.then(thread, ThreadEnded.make({ reason: "window" })),
        Story.clock("2027-01-29T11:59:00Z"),
        Story.then(thread),
        Story.clock("2027-01-29T12:00:00Z"),
        // Removed with its whole history: the event that asked for it too.
        Story.then(thread),
        Story.then(socialAccount, ThreadReleased.make({ threadId })),
        Story.state(thread, { _tag: "Absent" }),
      ).pipe(Effect.tap(() => Effect.sync(() => expect(rows.size).toBe(0))));
    },
  );

  it.effect(
    "past the platform's bound with no complete read, its comments are forgotten; a complete read in time keeps them",
    () => {
      const { story, rows } = makeStory([fact(c1, "Nice post")]);
      return story(
        Story.clock(published),
        ...followed("youtube"),
        Story.when(read([c1], true, "2026-12-01T12:00:00Z")),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1],
            nextReadAt: at("2026-11-30T12:10:00Z"),
            refreshBy: at("2026-12-01T12:00:00Z"),
          }),
        ),
        // A complete read before the bound moves it: nothing is forgotten at the first.
        Story.clock("2026-12-01T11:00:00Z"),
        Story.when(read([c1], true, "2026-12-02T11:00:00Z")),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [],
            nextReadAt: at("2026-12-01T11:10:00Z"),
            refreshBy: at("2026-12-02T11:00:00Z"),
          }),
        ),
        Story.clock("2026-12-01T12:00:00Z"),
        Story.then(thread),
        Story.clock("2026-12-02T11:00:00Z"),
        Story.then(thread, CommentsExpired.make({ refreshBy: at("2026-12-02T11:00:00Z") })),
      ).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            const row = rows.get(c1);
            expect(row?.text).toBe("");
            expect(row?.author).toBe(null);
            expect(row?.expiredAt).not.toBe(null);
          }),
        ),
      );
    },
  );

  it.effect("a social account that left ends its threads; their removal follows 30 days on", () =>
    story(
      Story.clock(published),
      ...followed(),
      Story.when(EndThread.make({ threadId, reason: "disconnected" })),
      Story.then(thread, ThreadEnded.make({ reason: "disconnected" })),
      Story.advance("30 days"),
      Story.then(thread),
      Story.then(socialAccount, ThreadReleased.make({ threadId })),
      Story.state(thread, { _tag: "Absent" }),
    ),
  );
});
