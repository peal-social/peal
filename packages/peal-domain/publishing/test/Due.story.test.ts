import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { PostId } from "peal-domain-shared/Post.id";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Due } from "../src/Post/Due.query.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { type PostRow, waitsWithin } from "../src/Post/PostIndex.ts";
import { as, at, created, post, scheduled, scheduler, story } from "./fixtures.ts";

// The staff's read of publishing's health: the posts due within the hour
// and those overdue, across every workspace. Synthetic ids only.

const later = Post.ref(PostId.make("post-2"));

describe("the posts due, for staff", () => {
  // The query reads Effect's clock, which the story's does not move: the
  // test clock is set to the time first.
  it.effect(
    "lists the posts due within the hour, soonest first, never their text, and nothing later",
    () =>
      TestClock.setTime(Date.parse("2026-11-20T09:00:00Z")).pipe(
        Effect.andThen(
          story(
            Story.clock("2026-11-20T09:00:00Z"),
            Story.given(post, created(), scheduled("2026-11-20T09:30:00Z")),
            Story.given(later, created(), scheduled("2026-11-20T12:00:00Z")),
            Story.provide(CurrentActor, staff("staff-7")),
            Story.query(Due, {}, (answer) => {
              assert.strictEqual(answer.soon.total, 1);
              assert.deepStrictEqual(answer.soon.posts, [
                {
                  postId: PostId.make("post-1"),
                  workspaceId: WorkspaceId.make("ws-1"),
                  scheduledAt: at("2026-11-20T09:30:00Z"),
                },
              ]);
              assert.strictEqual(answer.overdue.total, 0);
            }),
          ),
        ),
      ),
  );

  it.effect("counts a post still waiting five minutes past its time as overdue", () =>
    TestClock.setTime(Date.parse("2026-11-20T09:36:00Z")).pipe(
      Effect.andThen(
        story(
          Story.clock("2026-11-20T09:00:00Z"),
          Story.given(post, created(), scheduled("2026-11-20T09:30:00Z")),
          Story.given(later, created(), scheduled("2026-11-20T10:00:00Z")),
          Story.provide(CurrentActor, staff("staff-7")),
          Story.query(Due, {}, (answer) => {
            assert.strictEqual(answer.overdue.total, 1);
            assert.strictEqual(answer.overdue.posts[0]?.postId, PostId.make("post-1"));
            assert.strictEqual(answer.soon.total, 1);
            assert.strictEqual(answer.soon.posts[0]?.postId, PostId.make("post-2"));
          }),
        ),
      ),
    ),
  );

  it.effect("only staff read it, never a workspace's member", () =>
    story(as(scheduler), Story.query(Due, {}), Story.rejected(StaffOnly.make())),
  );
});

describe("a post waiting within a window", () => {
  const row = (status: PostRow["status"], iso: string | null): PostRow => ({
    postId: PostId.make("post-1"),
    workspaceId: WorkspaceId.make("ws-1"),
    status,
    result: null,
    scheduledAt: iso === null ? null : at(iso),
    createdAt: at("2026-11-19T09:00:00Z"),
    socialAccountIds: [],
    tagIds: [],
    queueId: null,
    firstLine: null,
  });
  const range = { from: Option.some(at("2026-11-20T09:00:00Z")), to: at("2026-11-20T10:00:00Z") };

  it("is a scheduled post whose time is from the start and before the end", () => {
    assert.isTrue(waitsWithin(range)(row("scheduled", "2026-11-20T09:00:00Z")));
    assert.isFalse(waitsWithin(range)(row("scheduled", "2026-11-20T10:00:00Z")));
    assert.isFalse(waitsWithin(range)(row("scheduled", "2026-11-20T08:59:59Z")));
    assert.isTrue(
      waitsWithin({ from: Option.none(), to: range.to })(row("scheduled", "2020-01-01T00:00:00Z")),
    );
    assert.isFalse(waitsWithin(range)(row("publishing", "2026-11-20T09:30:00Z")));
    assert.isFalse(waitsWithin(range)(row("draft", null)));
    assert.isTrue(DateTime.isDateTime(range.to));
  });
});
