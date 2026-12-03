import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import type { Content } from "../src/Post/Content.ts";
import { Files, FileUnavailable } from "../src/Post/Files.external.ts";
import { PostScheduled, SchedulePost } from "../src/Post/SchedulePost.command.ts";
import { PostUnscheduled, UnschedulePost } from "../src/Post/UnschedulePost.command.ts";
import {
  at,
  as,
  author,
  created,
  granted,
  mastodon,
  november,
  paris,
  post,
  postId,
  scheduleAt,
  scheduler,
  standing,
  story,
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
        PostUnscheduled.make({ revision: 2, freed: { slot: null, month: november } }),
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
});
