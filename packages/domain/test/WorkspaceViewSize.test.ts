import { describe, expect, it } from "@effect/vitest";
import { PostId, PostTargetId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import { Peal } from "../src/Peal.model.ts";
import { Post } from "../src/publishing/Post.aggregate.ts";
import {
  PostCancelled,
  PostCreated,
  PostPublishingStarted,
  PostUpdated,
} from "../src/publishing/Post.command.ts";
import { PostStatus } from "../src/publishing/Post.command.ts";
import { WorkspacePosts } from "../src/publishing/Publishing.model.ts";
import {
  isFinishedPost,
  lengthOf as entryLengthOf,
  maxOpenPostsLength,
  maxWorkspacePostsLength,
  openPostsLength,
} from "../src/publishing/WorkspacePostsLimit.ts";

type Posts = (typeof WorkspacePosts)["~state"];

const workspaceId = WorkspaceId.make("ws_size");
const targets = [
  {
    firstComment: "First",
    platform: "x" as const,
    socialAccountId: SocialAccountId.make("soc_size"),
    targetId: PostTargetId.make("tgt_size"),
  },
];
const mebibyte = 1024 * 1024;
const partsOf = (length: number) => [{ mediaIds: [], text: "a".repeat(length) }];

const inputOf = <Event extends { readonly postId: PostId }>(event: Event) => ({
  envelope: {
    at: DateTime.makeUnsafe("2026-12-24T08:00:00.000Z"),
    commandId: "cmd_size",
    correlationId: "cmd_size",
    id: event.postId,
    seq: 1,
    stream: `Post/${event.postId}`,
  },
  event,
  name: "Post" as const,
  source: Post.ref(event.postId),
});

const apply = (
  view: Posts | null,
  input: Parameters<(typeof WorkspacePosts)["evolve"]>[1],
): Posts => WorkspacePosts.evolve(view, input) ?? { posts: {} };

const created = (postId: string, length: number) =>
  inputOf(
    new PostCreated({
      idempotencyKey: `idem_${postId}`,
      parts: partsOf(length),
      postId: PostId.make(postId),
      targets,
      workspaceId,
    }),
  );
const cancelled = (postId: string) =>
  inputOf(new PostCancelled({ postId: PostId.make(postId), workspaceId }));

/** `count` posts of `length` characters each, that were cancelled. */
const finishedPosts = (count: number, length = mebibyte): Posts =>
  Array.from({ length: count }, (_, index) => `post_old_${String(index)}`).reduce<Posts>(
    (view, postId) => apply(apply(view, created(postId, length)), cancelled(postId)),
    { posts: {} },
  );

const lengthOf = (view: Posts): number => JSON.stringify(view.posts).length;

describe("how large a workspace's lists get", () => {
  it("no view keeps a copy of itself for each change", () => {
    const emitting = Peal.views.filter((view) => view.definition.events?.length !== 0);

    expect(emitting.map((view) => view.viewName)).toEqual([]);
  });

  it("shortens the oldest finished posts to make room for a new one", () => {
    const full = finishedPosts(7);
    expect(full.posts["post_old_0"]?.parts).toBeDefined();

    const after = apply(full, created("post_new", mebibyte + 1000));

    expect(after.posts["post_old_0"]).toEqual({
      ...full.posts["post_old_0"],
      parts: undefined,
      targets: [
        {
          platform: "x",
          socialAccountId: SocialAccountId.make("soc_size"),
          status: "cancelled",
          targetId: PostTargetId.make("tgt_size"),
        },
      ],
    });
    expect(after.posts["post_old_1"]?.parts).toBeDefined();
    expect(after.posts["post_new"]?.parts).toEqual(partsOf(mebibyte + 1000));
    expect(lengthOf(after)).toBeLessThan(maxWorkspacePostsLength + 1000);
  });

  it("leaves finished posts out once shortening them is not enough", () => {
    let view = finishedPosts(200, 10);
    for (let index = 0; index < 7; index += 1) {
      view = apply(view, created(`post_open_${String(index)}`, mebibyte));
    }

    const after = apply(view, created("post_new", mebibyte - 30_000));

    expect(after.posts["post_old_0"]).toBeUndefined();
    expect(after.posts["post_old_199"]).toBeDefined();
    expect(after.posts["post_open_0"]).toEqual(view.posts["post_open_0"]);
    expect(after.posts["post_new"]?.parts).toBeDefined();
    expect(lengthOf(after)).toBeLessThan(maxWorkspacePostsLength + 10_000);
  });

  it("never grows past its limit, whatever is sent before the list caught up", () => {
    let view: Posts = { posts: {} };
    for (let index = 0; index < 12; index += 1) {
      view = apply(view, created(`post_${String(index)}`, mebibyte));
    }
    expect(Object.keys(view.posts)).toHaveLength(7);
    expect(lengthOf(view)).toBeLessThan(maxWorkspacePostsLength);

    // The oldest post would grow to three times its size.
    const edited = apply(
      view,
      inputOf(
        new PostUpdated({
          parts: partsOf(3 * mebibyte),
          postId: PostId.make("post_0"),
          revision: 1,
          targets,
          workspaceId,
        }),
      ),
    );
    expect(lengthOf(edited)).toBeLessThan(maxWorkspacePostsLength);
    expect(edited.posts["post_0"]).toMatchObject({ partCount: 1, revision: 1, status: "draft" });
    // Without its accounts, it cannot be approved or published with half its text.
    expect(edited.posts["post_0"]?.targets).toBeUndefined();
    expect(edited.posts["post_0"]?.parts).toBeUndefined();
  });

  it("counts only open posts against the room a new post has", () => {
    const view = apply(
      apply(finishedPosts(3), created("post_a", mebibyte)),
      created("post_b", mebibyte),
    );
    const publishing = apply(
      view,
      inputOf(new PostPublishingStarted({ postId: PostId.make("post_b"), round: 1, workspaceId })),
    );

    const open = openPostsLength(publishing.posts, "post_none");
    expect(open).toBeGreaterThan(2 * mebibyte);
    expect(open).toBeLessThan(2 * mebibyte + 2000);
    expect(openPostsLength(publishing.posts, "post_a")).toBeLessThan(mebibyte + 1000);
    expect(maxOpenPostsLength).toBeLessThan(maxWorkspacePostsLength);
  });

  it("measures every PostStatus consistently and matches exact JSON length with or without cache", () => {
    const posts: Record<string, { readonly status: PostStatus; readonly text: string }> = {};
    let expectedTotalOpen = 0;

    for (const status of PostStatus.literals) {
      const entry = { status, text: `Synthetic copy for ${status}` };
      posts[`post_${status}`] = entry;
      const expectedEntryLength = JSON.stringify(entry).length;
      expect(entryLengthOf(entry)).toBe(expectedEntryLength);
      // Repeated call hits WeakMap cache and returns the exact same length.
      expect(entryLengthOf(entry)).toBe(expectedEntryLength);
      // Freshly cloned object misses WeakMap cache and returns the exact same length.
      expect(entryLengthOf({ ...entry })).toBe(expectedEntryLength);

      const finished = status === "published" || status === "cancelled";
      expect(isFinishedPost(entry)).toBe(finished);
      if (!finished) {
        expectedTotalOpen += expectedEntryLength;
      }
    }

    expect(openPostsLength(posts, "post_absent")).toBe(expectedTotalOpen);
    for (const status of PostStatus.literals) {
      const id = `post_${status}`;
      const entry = posts[id];
      const subtracted =
        entry !== undefined && !isFinishedPost(entry) ? JSON.stringify(entry).length : 0;
      expect(openPostsLength(posts, id)).toBe(expectedTotalOpen - subtracted);
    }
  });
});
