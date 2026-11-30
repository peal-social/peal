import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { FingerprintDropped } from "../src/Duplicates/DropFingerprint.command.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { DropTarget, LastTargetLeft, TargetDropped } from "../src/Post/DropTarget.command.ts";
import { InvalidTransition } from "../src/Post/InvalidTransition.rejection.ts";
import { LeaveOutRest } from "../src/Post/LeaveOutRest.command.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { StartPublishing } from "../src/Post/StartPublishing.command.ts";
import type { Live } from "../src/Post/Target.ts";

const live = (id: string): Live => ({ _tag: "Live", platformPostId: id, permalink: null, keptPrivate: false, thumbnailNotSet: false });
const published = (id: string, when = "2026-11-30T12:00:00Z") =>
  new TargetSettled({
    targetId: t1,
    round: 1,
    settlement: { _tag: "Published", platformPostId: id, permalink: null, keptPrivate: false, thumbnailNotSet: false, publishedAt: at(when) },
  });
import {
  as,
  at,
  bluesky,
  created,
  hello,
  post,
  postId,
  scheduled,
  scheduler,
  standing,
  started,
  story,
  t1,
  t2,
  thread,
  twoTargets,
} from "./fixtures.ts";

// Synthetic ids and text only.

const noon = "2026-11-30T12:00:00Z";

describe("taking a social account off a post that waits", () => {
  it.effect("the target is dropped, its fingerprint goes, and the post goes out on the others", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(Fingerprints.ref(bluesky), new FingerprintKept({ postId, digest: digestOf(hello), at: at(noon) })),
      Story.given(post, created(undefined, twoTargets), scheduled(noon)),
      as(scheduler),
      Story.when(new DropTarget({ postId, targetId: t2 })),
      Story.then(post, new TargetDropped({ targetId: t2 })),
      standing("Scheduled", 1),
      Story.then(Fingerprints.ref(bluesky), new FingerprintDropped({ postId })),
    ),
  );

  it.effect("the last social account left is refused: cancel the post instead", () =>
    story(
      Story.given(post, created(), scheduled(noon)),
      as(scheduler),
      Story.when(new DropTarget({ postId, targetId: t1 })),
      Story.rejected(new LastTargetLeft()),
    ),
  );

  it.effect("a draft has no social account to drop, nor a post already going out", () =>
    story(
      Story.given(post, created(undefined, twoTargets)),
      as(scheduler),
      Story.when(new DropTarget({ postId, targetId: t2 })),
      Story.rejected(new InvalidTransition({ status: "Draft", action: "drop" })),
    ),
  );

  it.effect("a dropped social account counts for nothing in the post's result", () =>
    story(
      Story.clock(noon),
      Story.given(post, created(undefined, twoTargets), scheduled(noon), new TargetDropped({ targetId: t2 })),
      Story.when(new StartPublishing({ postId, revision: 1 })),
      Story.then(post, started(), new CallStarted({ targetId: t1, round: 1, part: 0, attempt: 1, idempotencyKey: "target-1/1/0/1" })),
      Story.call(Platform.publish, { targetId: t1 }),
      Story.succeed(Platform.publish, live("status-1")),
      Story.then(
        post,
        new CallEnded({ targetId: t1, round: 1, part: 0, attempt: 1, outcome: live("status-1"), after: { _tag: "Stop" } }),
        published("status-1"),
        new PostFinished({ result: "published" }),
      ),
    ),
  );
});

describe("leaving out the parts that did not go out", () => {
  // A thread whose first part is live and whose second was refused.
  const halfThread = [
    created(thread),
    scheduled(noon),
    started(),
    new CallStarted({ targetId: t1, round: 1, part: 0, attempt: 1, idempotencyKey: "target-1/1/0/1" }),
    new CallEnded({ targetId: t1, round: 1, part: 0, attempt: 1, outcome: live("status-1"), after: { _tag: "Next", part: 1, delaySeconds: 60 } }),
    new CallStarted({ targetId: t1, round: 1, part: 1, attempt: 1, idempotencyKey: "target-1/1/1/1" }),
    new CallEnded({
      targetId: t1,
      round: 1,
      part: 1,
      attempt: 1,
      outcome: { _tag: "Refused", refusal: "BadRequest", code: "anything", retryAfterMillis: null },
      after: { _tag: "Stop" },
    }),
    new TargetSettled({ targetId: t1, round: 1, settlement: { _tag: "Failed", reason: "contentRejected", code: "anything" } }),
    new PostFinished({ result: "partiallyPublished" }),
  ];

  it.effect("the target counts as published as the parts that are live, and the result is revised", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(post, ...halfThread),
      as(scheduler),
      Story.when(new LeaveOutRest({ postId, targetId: t1 })),
      Story.then(
        post,
        new TargetSettled({
          targetId: t1,
          round: 1,
          settlement: {
            _tag: "Published",
            platformPostId: "status-1",
            permalink: null,
            keptPrivate: false,
            thumbnailNotSet: false,
            publishedAt: at("2026-11-30T13:00:00Z"),
            partsLeftOut: true,
          },
        }),
        new PostFinished({ result: "published" }),
      ),
    ),
  );

  it.effect("a target with nothing live, or one published, has nothing to leave out", () =>
    story(
      Story.given(post, created(), scheduled(noon)),
      as(scheduler),
      Story.when(new LeaveOutRest({ postId, targetId: t1 })),
      Story.rejected(new InvalidTransition({ status: "Pending", action: "leaveOutRest" })),
    ),
  );
});
