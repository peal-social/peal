import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { ApprovePost, PostApproved } from "../src/Approval/ApprovePost.command.ts";
import { requestIdOf } from "../src/Approval/Request.id.ts";
import { subjectOf } from "../src/Approval/Subject.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import type { Content } from "../src/Post/Content.ts";
import { DeletePost, PostDeleted } from "../src/Post/DeletePost.command.ts";
import { Files, FileUnavailable } from "../src/Post/Files.external.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { RetryTarget, TargetRetried } from "../src/Post/RetryTarget.command.ts";
import {
  ApprovalRequested,
  PostScheduled,
  SchedulePost,
} from "../src/Post/SchedulePost.command.ts";
import {
  PostMissed,
  PublishingStarted,
  StartPublishing,
} from "../src/Post/StartPublishing.command.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { PostUnscheduled, UnschedulePost } from "../src/Post/UnschedulePost.command.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import {
  at,
  as,
  author,
  created,
  granted,
  mastodon,
  november,
  oneTarget,
  paris,
  post,
  postId,
  reviewer,
  scheduleAt,
  scheduler,
  standing,
  story,
  t1,
  ws,
  known,
  file,
} from "./fixtures.ts";

// Synthetic ids and text only.

const photo = MediaAssetId.make("asset-photo");
const clip = MediaAssetId.make("asset-clip");
const withFiles: Content = {
  parts: [
    { text: "With two files", media: [photo, clip], delaySeconds: 0 },
    { text: "The same file again", media: [photo], delaySeconds: 0 },
  ],
};
const fingerprints = Fingerprints.ref(mastodon);
const scheduling = SchedulePost.make({
  postId,
  workspaceId: ws,
  when: { _tag: "Instant", at: at("2026-11-20T10:00:00Z"), timeZone: paris },
  queueId: null,
});
const scheduledEvent = PostScheduled.make({
  scheduledBy: author,
  schedule: scheduleAt("2026-11-20T10:00:00Z"),
  revision: 1,
  slot: null,
  month: november,
  freed: { slot: null, month: null },
});

describe("the files a post shows", () => {
  it.effect(
    "given a time, the post holds each file it shows once, under the event that asked",
    () =>
      story(
        Story.clock("2026-11-20T09:00:00Z"),
        Story.given(post, created(withFiles)),
        as(scheduler),
        granted(),
        known({ files: [file("asset-photo"), file("asset-clip")] }),
        Story.when(scheduling),
        Story.then(post, scheduledEvent),
        standing("Scheduled", 1),
        Story.then(
          fingerprints,
          FingerprintKept.make({
            postId,
            digest: digestOf(withFiles),
            at: at("2026-11-20T10:00:00Z"),
          }),
        ),
        Story.call(Files.hold, { assetId: photo, postId, workspaceId: ws }),
        Story.succeed(Files.hold, undefined),
        Story.call(Files.hold, { assetId: clip, postId, workspaceId: ws }),
        Story.fail(Files.hold, FileUnavailable.make({ assetId: clip })),
      ),
  );

  it.effect("taken back to draft, the post lets its files go", () =>
    story(
      Story.clock("2026-11-20T09:00:00Z"),
      Story.given(post, created(withFiles), scheduledEvent),
      as(scheduler),
      Story.when(UnschedulePost.make({ postId })),
      Story.then(
        post,
        PostUnscheduled.make({
          revision: 2,
          freed: { slot: null, month: november },
          released: [photo, clip],
        }),
      ),
      Story.call(Allowance.release, { claimId: "post-1@2026-11" }),
      Story.succeed(Allowance.release, undefined),
      Story.then(fingerprints),
      Story.call(Files.release, { assetId: photo, postId }),
      Story.succeed(Files.release, undefined),
      Story.call(Files.release, { assetId: clip, postId }),
      Story.succeed(Files.release, undefined),
    ),
  );

  it.effect("missed past its deadline, the post lets its files go", () =>
    story(
      Story.clock("2026-11-20T12:00:00Z"),
      Story.given(post, created(withFiles), scheduledEvent),
      Story.when(StartPublishing.make({ postId, revision: 1 })),
      Story.then(post, PostMissed.make({ revision: 1, released: [photo, clip] })),
      Story.call(Files.release, { assetId: photo, postId }),
      Story.succeed(Files.release, undefined),
      Story.call(Files.release, { assetId: clip, postId }),
      Story.succeed(Files.release, undefined),
    ),
  );

  it.effect("a retried target re-holds the post's files and lets them go when finished", () => {
    const onePartWithFiles: Content = {
      parts: [{ text: "With two files", media: [photo, clip], delaySeconds: 0 }],
    };
    return story(
      Story.clock("2026-11-20T12:05:00Z"),
      Story.given(
        post,
        created(onePartWithFiles),
        scheduledEvent,
        PostMissed.make({ revision: 1, released: [photo, clip] }),
      ),
      as(scheduler),
      Story.when(RetryTarget.make({ postId, targetId: t1 })),
      Story.then(
        post,
        TargetRetried.make({ targetId: t1, round: 2 }),
        CallStarted.make({
          targetId: t1,
          round: 2,
          part: 0,
          attempt: 1,
          idempotencyKey: "target-1/2/0/1",
        }),
      ),
      Story.call(Files.hold, { assetId: photo, postId, workspaceId: ws }),
      Story.succeed(Files.hold, undefined),
      Story.call(Files.hold, { assetId: clip, postId, workspaceId: ws }),
      Story.succeed(Files.hold, undefined),
      Story.call(Platform.publish, { idempotencyKey: "target-1/2/0/1" }),
      Story.succeed(Platform.publish, {
        _tag: "Live",
        platformPostId: "platform-1",
        permalink: null,
        keptPrivate: false,
        thumbnailNotSet: false,
      }),
      Story.then(
        post,
        CallEnded.make({
          targetId: t1,
          round: 2,
          part: 0,
          attempt: 1,
          outcome: {
            _tag: "Live",
            platformPostId: "platform-1",
            permalink: null,
            keptPrivate: false,
            thumbnailNotSet: false,
          },
          after: { _tag: "Stop" },
        }),
        TargetSettled.make({
          targetId: t1,
          round: 2,
          settlement: {
            _tag: "Published",
            platformPostId: "platform-1",
            permalink: null,
            keptPrivate: false,
            thumbnailNotSet: false,
            publishedAt: at("2026-11-20T12:05:00Z"),
          },
        }),
        PostFinished.make({ result: "published", released: [photo, clip] }),
      ),
      Story.call(Files.release, { assetId: photo, postId }),
      Story.succeed(Files.release, undefined),
      Story.call(Files.release, { assetId: clip, postId }),
      Story.succeed(Files.release, undefined),
    );
  });

  it.effect("deleted while publishing (between attempts), the post lets its files go", () =>
    story(
      Story.clock("2026-11-20T10:05:00Z"),
      Story.given(
        post,
        created(withFiles),
        scheduledEvent,
        PublishingStarted.make({ revision: 1 }),
      ),
      as(scheduler),
      Story.when(DeletePost.make({ postId })),
      Story.then(post, PostDeleted.make({ released: [photo, clip] })),
      standing("Deleted", 0),
      Story.call(Files.release, { assetId: photo, postId }),
      Story.succeed(Files.release, undefined),
      Story.call(Files.release, { assetId: clip, postId }),
      Story.succeed(Files.release, undefined),
    ),
  );

  it.effect("approved late (sent back to draft), the post lets its files go", () => {
    const requestId = requestIdOf(postId, 1);
    const subjectHash = subjectOf(withFiles, oneTarget);
    return story(
      Story.clock("2026-11-20T12:00:00Z"),
      Story.given(
        post,
        created(withFiles),
        ApprovalRequested.make({
          requestId,
          subjectHash,
          requestedBy: author,
          asker: "person",
          schedule: scheduleAt("2026-11-20T10:00:00Z"),
          revision: 1,
          slot: null,
          month: november,
          freed: { slot: null, month: null },
        }),
      ),
      as(reviewer),
      granted(),
      Story.when(ApprovePost.make({ postId, requestId, subjectHash })),
      Story.then(
        post,
        PostApproved.make({
          requestId,
          subjectHash,
          by: author,
          late: true,
          revision: 2,
          freed: { slot: null, month: november },
          released: [photo, clip],
        }),
      ),
      standing("Draft", 2),
      Story.call(Allowance.release, { claimId: "post-1@2026-11" }),
      Story.succeed(Allowance.release, undefined),
      Story.then(fingerprints),
      Story.call(Files.release, { assetId: photo, postId }),
      Story.succeed(Files.release, undefined),
      Story.call(Files.release, { assetId: clip, postId }),
      Story.succeed(Files.release, undefined),
    );
  });
});
