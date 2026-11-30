import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { SchedulePost } from "../src/Post/SchedulePost.command.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import {
  as,
  at,
  created,
  granted,
  hello,
  mastodon,
  post,
  postId,
  paris,
  scheduled,
  scheduler,
  started,
  story,
  t1,
  ws,
  standing,
  known,
} from "./fixtures.ts";

describe("sending a post once", () => {
  it.effect("at its time the post goes out, and the platform's answer is recorded with the call", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      known(),
      Story.when(
        new SchedulePost({
          postId,
          workspaceId: ws,
          when: { _tag: "Instant", at: at("2026-11-30T10:00:00Z"), timeZone: paris },
          queueId: null,
        }),
      ),
      Story.then(post, scheduled("2026-11-30T10:00:00Z")),
      Story.then(
        Fingerprints.ref(mastodon),
        new FingerprintKept({ postId, digest: digestOf(hello), at: at("2026-11-30T10:00:00Z") }),
      ),
      standing("Scheduled", 1),
      Story.clock("2026-11-30T10:00:00Z"),
      Story.then(
        post,
        started(),
        new CallStarted({ targetId: t1, round: 1, part: 0, attempt: 1, idempotencyKey: "target-1/1/0/1" }),
      ),
      Story.call(Platform.publish, { socialAccountId: mastodon, postId, targetId: t1, part: 0, idempotencyKey: "target-1/1/0/1" }),
      Story.succeed(Platform.publish, {
        _tag: "Live",
        platformPostId: "status-1",
        permalink: "https://social.example/@peal/1",
        keptPrivate: false,
        thumbnailNotSet: false,
      }),
      Story.then(
        post,
        new CallEnded({
          targetId: t1,
          round: 1,
          part: 0,
          attempt: 1,
          outcome: {
            _tag: "Live",
            platformPostId: "status-1",
            permalink: "https://social.example/@peal/1",
            keptPrivate: false,
            thumbnailNotSet: false,
          },
          after: { _tag: "Stop" },
        }),
        new TargetSettled({
          targetId: t1,
          round: 1,
          settlement: {
            _tag: "Published",
            platformPostId: "status-1",
            permalink: "https://social.example/@peal/1",
            keptPrivate: false,
            thumbnailNotSet: false,
            publishedAt: at("2026-11-30T10:00:00Z"),
          },
        }),
        new PostFinished({ result: "published" }),
      ),
    ),
  );
});
