import { randomUUID } from "node:crypto";

import type { Browser } from "@e2e-dev/web";
import { Effect, Schedule, Schema } from "effect";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { clientAt, memberOptions } from "./domain.ts";
import { cookieOf, serverUrl, testRoute } from "./session.ts";

const PlatformSchema = Schema.Struct({
  posts: Schema.Array(
    Schema.Struct({
      platformPostId: Schema.String,
      text: Schema.optionalKey(Schema.String),
    })
  ),
});

// What the run's fake platform holds (`GET /test/platform`).
const fakePosts = async () => {
  const answer = await fetch(`${serverUrl()}/test/platform`);

  return Schema.decodeUnknownSync(PlatformSchema, {
    onExcessProperty: "ignore",
  })(await answer.json()).posts;
};

/**
 * A post the member the browser is signed in as sends now to the
 * workspace's account `socialAccountId`, as the composer's Publish now
 * does (the publishing model's `SendPost`). The run's platforms are its
 * fake one, so nothing leaves the machine. Answers the post's id and its
 * id on the fake platform, once the platform holds it.
 */
export const publishedPost = async (
  browser: Browser,
  baseUrl: string,
  workspaceId: string,
  socialAccountId: string,
  text: string
): Promise<{ readonly platformPostId: string; readonly postId: string }> => {
  const postId = PostId.make(randomUUID());
  const options = memberOptions(baseUrl, await cookieOf(browser), workspaceId);
  const sentBefore = await fakePosts();
  const before = sentBefore.length;

  await Effect.runPromise(
    Effect.gen(function* sent() {
      const publishing = yield* PublishingApi.Client;

      yield* publishing.SendPost(
        {
          allowDuplicate: true,
          content: { parts: [{ delaySeconds: 0, media: [], text }] },
          postId,
          queueId: null,
          targets: [
            {
              socialAccountId: SocialAccountId.make(socialAccountId),
              targetId: PostTargetId.make(`${postId}/${socialAccountId}`),
            },
          ],
          when: { _tag: "Now", timeZone: TimeZone.make("UTC") },
          workspaceId: WorkspaceId.make(workspaceId),
        },
        { ...options, consistency: "strong" }
      );
    }).pipe(
      Effect.provide(clientAt(PublishingApi.layerClient, baseUrl, "publishing"))
    )
  );

  // The post goes out on its own, a moment after it is scheduled.
  const platformPostId = await Effect.runPromise(
    Effect.promise(fakePosts).pipe(
      Effect.map((posts) => posts.slice(before).at(-1)?.platformPostId),
      Effect.filterOrFail((found) => found !== undefined),
      Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 120 })
    )
  );

  return { platformPostId, postId };
};

/**
 * Someone's comment under a post on the fake platform, then the inbox's
 * comments sweep run at once (`POST /test/jobs/inboxComments`), which
 * reads it, as its cron would within ten minutes. Its author is the fake
 * platform's reader, `@reader@fake.invalid`.
 */
export const commentedPost = async (
  platformPostId: string,
  text: string
): Promise<void> => {
  const planted = await testRoute("/test/inbox/comments", {
    platformCommentId: randomUUID(),
    platformPostId,
    text,
  });

  if (!planted.ok) {
    throw new Error(`Planting a comment answered ${String(planted.status)}`);
  }

  // The inbox follows the post a moment after it went out: the sweep runs
  // a few times, as a thread read once is not due again for a while.
  await Effect.runPromise(
    Effect.promise(async () => {
      const swept = await testRoute("/test/jobs/inboxComments", {});

      if (!swept.ok) {
        throw new Error(`The comments sweep answered ${String(swept.status)}`);
      }
    }).pipe(Effect.repeat({ schedule: Schedule.spaced("1 second"), times: 4 }))
  );
};
