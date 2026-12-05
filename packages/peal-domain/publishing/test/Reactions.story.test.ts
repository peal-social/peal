import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { Announcements, type Fact } from "../src/Announcements.ts";
import { Reader } from "../src/Feeds/Reader.external.ts";
import { Likes } from "../src/FollowUps/Likes.external.ts";
import { Responder } from "../src/FollowUps/Responder.external.ts";
import { Lookups } from "../src/Lookup/Lookups.external.ts";
import { Files } from "../src/Post/Files.external.ts";
import { Members } from "../src/Post/Members.external.ts";
import { type FailedRound, Notices } from "../src/Post/Notices.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { MemoryPostIndex } from "../src/Post/PostIndex.ts";
import type { Live } from "../src/Post/Target.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { type WentLive, Watching } from "../src/Post/Watching.ts";
import { type SettledRound, Webhooks } from "../src/Post/Webhooks.ts";
import { Publishing, PublishingHandlers } from "../src/Publishing.model.ts";
import { Directory } from "../src/Rules/Directory.external.ts";
import { Reach } from "../src/Rules/Reach.external.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { SendTarget } from "../src/Send/SendTarget.saga.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import { TokenExpired } from "../src/Send/TokenExpired.rejection.ts";
import {
  at,
  author,
  created,
  mastodon,
  post,
  postId,
  round,
  scheduled,
  started,
  t1,
  ws,
} from "./fixtures.ts";

// What other models hear of a post's round, through publishing's ports
// (`Telling`, `Noticing`, `Watchers`), recorded as the server would send
// them. Synthetic ids only.

interface Told {
  readonly settled: Array<SettledRound>;
  readonly failed: Array<FailedRound>;
  readonly followed: Array<WentLive>;
  readonly tracked: Array<WentLive>;
  readonly announced: Array<Fact>;
}

/** A story whose ports record what they were told, in `told`. */
const recording = () => {
  const told: Told = { settled: [], failed: [], followed: [], tracked: [], announced: [] };
  const ports = Layer.mergeAll(
    Layer.succeed(
      Webhooks,
      Webhooks.of({ settled: (each) => Effect.sync(() => void told.settled.push(each)) }),
    ),
    Layer.succeed(
      Notices,
      Notices.of({ failed: (each) => Effect.sync(() => void told.failed.push(each)) }),
    ),
    Layer.succeed(
      Watching,
      Watching.of({
        follow: (each) => Effect.sync(() => void told.followed.push(each)),
        track: (each) => Effect.sync(() => void told.tracked.push(each)),
      }),
    ),
    Layer.succeed(
      Announcements,
      Announcements.of({ announce: (each) => Effect.sync(() => void told.announced.push(each)) }),
    ),
  );
  const story = Story.make(Publishing, {
    layer: PublishingHandlers.pipe(Layer.provide(MemoryPostIndex), Layer.provide(ports)),
    stub: [
      Platform,
      Allowance,
      Files,
      Directory,
      Members,
      Reader,
      Likes,
      Responder,
      Lookups,
      Reach,
    ],
  });
  return { told, story };
};

const noon = "2026-11-30T12:00:00Z";

const live: Live = {
  _tag: "Live",
  platformPostId: "status-1",
  permalink: "https://social.example/@peal/status-1",
  keptPrivate: false,
  thumbnailNotSet: false,
};

const due = [
  Story.clock(noon),
  Story.given(post, created(), scheduled(noon), started()),
  Story.start(SendTarget, round(), { postId, targetId: t1, round: 1 }),
  Story.then(
    post,
    CallStarted.make({
      targetId: t1,
      round: 1,
      part: 0,
      attempt: 1,
      idempotencyKey: "target-1/1/0/1",
    }),
  ),
  Story.call(Platform.publish, { idempotencyKey: "target-1/1/0/1" }),
] as const;

describe("a post's round, told to the models that watch it", () => {
  it.effect(
    "published: the endpoints hear of it once, the inbox follows it and analytics counts it",
    () => {
      const { told, story } = recording();
      return story(
        ...due,
        Story.succeed(Platform.publish, live),
        Story.then(
          post,
          CallEnded.make({
            targetId: t1,
            round: 1,
            part: 0,
            attempt: 1,
            outcome: live,
            after: { _tag: "Stop" },
          }),
          TargetSettled.make({
            targetId: t1,
            round: 1,
            settlement: {
              _tag: "Published",
              platformPostId: "status-1",
              permalink: live.permalink,
              keptPrivate: false,
              thumbnailNotSet: false,
              publishedAt: at(noon),
            },
          }),
          PostFinished.make({ result: "published" }),
        ),
      ).pipe(
        Effect.andThen(
          Effect.sync(() => {
            assert.strictEqual(told.settled.length, 1);
            const [settled] = told.settled;
            assert.strictEqual(settled?.eventId, "Post/post-1:6");
            assert.deepStrictEqual(settled?.parts, { count: 1, live: 1 });
            assert.strictEqual(settled?.settlement._tag, "Published");
            assert.strictEqual(settled?.socialAccountId, mastodon);
            const expected: WentLive = {
              workspaceId: ws,
              socialAccountId: mastodon,
              postId,
              targetId: t1,
              platformPostId: "status-1",
              permalink: live.permalink,
              publishedAt: at(noon),
              story: false,
            };
            assert.deepStrictEqual(told.followed, [expected]);
            assert.deepStrictEqual(told.tracked, [expected]);
            assert.deepStrictEqual(told.failed, []);
            // The author hears it went live, and the post finished announcement fires once.
            assert.deepStrictEqual(
              told.announced.map((fact) => [fact._tag, fact.eventId]),
              [
                ["Live", "Post/post-1:6"],
                ["Finished", "Post/post-1:7"],
              ],
            );
          }),
        ),
      );
    },
  );

  it.effect(
    "failed: the endpoints and the post's author hear of it under a notice id made from the round, and nothing follows it",
    () => {
      const { told, story } = recording();
      return story(
        ...due,
        Story.fail(Platform.publish, TokenExpired.make()),
        Story.then(
          post,
          CallEnded.make({
            targetId: t1,
            round: 1,
            part: 0,
            attempt: 1,
            outcome: {
              _tag: "Refused",
              refusal: "TokenExpired",
              code: null,
              retryAfterMillis: null,
            },
            after: { _tag: "Stop" },
          }),
          TargetSettled.make({
            targetId: t1,
            round: 1,
            settlement: { _tag: "Failed", reason: "tokenExpired", code: null },
          }),
          PostFinished.make({ result: "failed" }),
        ),
      ).pipe(
        Effect.andThen(
          Effect.sync(() => {
            assert.strictEqual(told.settled.length, 1);
            assert.deepStrictEqual(told.settled[0]?.parts, { count: 1, live: 0 });
            assert.deepStrictEqual(told.failed, [
              {
                noticeId: "publishing:settled:target-1:1",
                workspaceId: ws,
                authorId: author,
                postId,
                socialAccountId: mastodon,
                reason: "tokenExpired",
              },
            ]);
            assert.deepStrictEqual(told.followed, []);
            assert.deepStrictEqual(told.tracked, []);
            assert.deepStrictEqual(
              told.announced.map((fact) => [fact._tag, fact.eventId]),
              [["Finished", "Post/post-1:7"]],
            );
          }),
        ),
      );
    },
  );
});
