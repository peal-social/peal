import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import {
  type ChangeKind,
  type ChangeOutcome,
  changeIdOf,
  type LiveMetadata,
  type PartToChange,
} from "../src/Change/Change.ts";
import { ChangeTarget } from "../src/Change/ChangeTarget.saga.ts";
import {
  ChangeCallEnded,
  ChangeFailed,
  TargetCommentsUpdated,
  TargetMetadataUpdated,
  TargetPinned,
  TargetUnpinned,
} from "../src/Change/EndChangeCall.command.ts";
import { PinTarget } from "../src/Change/PinTarget.command.ts";
import { SetCommentsEnabled } from "../src/Change/SetCommentsEnabled.command.ts";
import { ChangeCallStarted } from "../src/Change/StartChangeCall.command.ts";
import { UnpinTarget } from "../src/Change/UnpinTarget.command.ts";
import { ChangeRequested } from "../src/Change/UnpublishTarget.command.ts";
import { UpdateTargetMetadata } from "../src/Change/UpdateTargetMetadata.command.ts";
import { Details } from "../src/Post/Details.view.ts";
import { InvalidTransition } from "../src/Post/InvalidTransition.rejection.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { RetryPost } from "../src/Post/RetryPost.command.ts";
import { TargetRetried } from "../src/Post/RetryTarget.command.ts";
import type { Live } from "../src/Post/Target.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { BadRequest } from "../src/Send/BadRequest.rejection.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import {
  as,
  at,
  author,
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
  twoTargets,
} from "./fixtures.ts";

// Synthetic ids and text only.

const noon = "2026-11-30T12:00:00Z";
const publisher = [...scheduler, "post:publish"];
const changeId = changeIdOf(t1, 1);

const live = (id: string): Live => ({
  _tag: "Live",
  platformPostId: id,
  permalink: null,
  keptPrivate: false,
  thumbnailNotSet: false,
});

const onePartPublished = [
  created(),
  scheduled(noon),
  started(),
  CallStarted.make({
    targetId: t1,
    round: 1,
    part: 0,
    attempt: 1,
    idempotencyKey: "target-1/1/0/1",
  }),
  CallEnded.make({
    targetId: t1,
    round: 1,
    part: 0,
    attempt: 1,
    outcome: live("status-1"),
    after: { _tag: "Stop" },
  }),
  TargetSettled.make({
    targetId: t1,
    round: 1,
    settlement: {
      _tag: "Published",
      platformPostId: "status-1",
      permalink: null,
      keptPrivate: false,
      thumbnailNotSet: false,
      publishedAt: at(noon),
    },
  }),
  PostFinished.make({ result: "published" }),
];

const asked = (
  kind: ChangeKind,
  parts: ReadonlyArray<PartToChange>,
  n = 1,
  extra: { readonly commentsEnabled?: boolean; readonly metadata?: LiveMetadata } = {},
) =>
  ChangeRequested.make({
    targetId: t1,
    changeId: changeIdOf(t1, n),
    kind,
    part: 0,
    text: null,
    ...extra,
    parts,
    requestedBy: author,
  });

const callStarted = (n = 1) =>
  ChangeCallStarted.make({ targetId: t1, changeId: changeIdOf(t1, n), part: 0, attempt: 1 });

const callEnded = (outcome: ChangeOutcome, n = 1) =>
  ChangeCallEnded.make({
    targetId: t1,
    changeId: changeIdOf(t1, n),
    part: 0,
    attempt: 1,
    outcome,
    after: { _tag: "Stop" },
  });

describe("retrying every retryable failed target of a post", () => {
  it.effect("retries failed targets and never retries unconfirmed targets blindly", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(
        post,
        created(hello, twoTargets),
        scheduled(noon),
        started(),
        TargetSettled.make({
          targetId: t1,
          round: 1,
          settlement: { _tag: "Failed", reason: "unavailable", code: "http503" },
        }),
        TargetSettled.make({
          targetId: t2,
          round: 1,
          settlement: { _tag: "Unconfirmed", reason: "noResponse", attemptedAt: at(noon) },
        }),
        PostFinished.make({ result: "unconfirmed" }),
      ),
      as(scheduler),
      Story.when(RetryPost.make({ postId })),
      Story.then(post, TargetRetried.make({ targetId: t1, round: 2 })),
      standing("Publishing", 1),
      // Only target 1 is dispatched; target 2 stays unconfirmed and untouched.
      Story.then(
        post,
        CallStarted.make({
          targetId: t1,
          round: 2,
          part: 0,
          attempt: 1,
          idempotencyKey: "target-1/2/0/1",
        }),
      ),
      Story.call(Platform.publish, { targetId: t1, round: 2 }),
      Story.succeed(Platform.publish, live("status-retried")),
      Story.then(
        post,
        CallEnded.make({
          targetId: t1,
          round: 2,
          part: 0,
          attempt: 1,
          outcome: live("status-retried"),
          after: { _tag: "Stop" },
        }),
        TargetSettled.make({
          targetId: t1,
          round: 2,
          settlement: {
            _tag: "Published",
            platformPostId: "status-retried",
            permalink: null,
            keptPrivate: false,
            thumbnailNotSet: false,
            publishedAt: at("2026-11-30T13:00:00Z"),
          },
        }),
        PostFinished.make({ result: "unconfirmed" }),
      ),
      Story.view(Details, post, (details) => {
        if (details._tag !== "Created") throw new Error("expected created");
        const first = details.targets.find((target) => target.targetId === t1);
        const second = details.targets.find((target) => target.targetId === t2);
        if (first?.status._tag !== "Published") throw new Error("expected t1 published");
        if (second?.status._tag !== "Unconfirmed") throw new Error("expected t2 still unconfirmed");
      }),
    ),
  );

  it.effect("rejects when a post has only unconfirmed targets", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(
        post,
        created(),
        scheduled(noon),
        started(),
        TargetSettled.make({
          targetId: t1,
          round: 1,
          settlement: { _tag: "Unconfirmed", reason: "noResponse", attemptedAt: at(noon) },
        }),
        PostFinished.make({ result: "unconfirmed" }),
      ),
      as(scheduler),
      Story.when(RetryPost.make({ postId })),
      Story.rejected(InvalidTransition.make({ status: "Finished", action: "retry" })),
    ),
  );
});

describe("live post pin, unpin, comments toggle, and metadata updates", () => {
  it.effect("pins and unpins a published post through the change journal", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(post, ...onePartPublished),
      as(publisher),
      Story.when(PinTarget.make({ postId, targetId: t1 })),
      Story.then(post, asked("pin", [{ index: 0, platformPostId: "status-1" }], 1)),
      standing("Finished", 1),
      Story.then(post, callStarted(1)),
      Story.call(Platform.pin, { platformPostId: "status-1", part: 0, resumed: false }),
      Story.succeed(Platform.pin, {}),
      Story.then(
        post,
        callEnded({ _tag: "Pinned" }, 1),
        TargetPinned.make({ targetId: t1, changeId }),
      ),
      Story.saga(ChangeTarget, changeId, { _tag: "Completed", result: undefined }),
      Story.view(Details, post, (details) => {
        if (details._tag !== "Created") throw new Error("expected created");
        if (details.targets[0]?.pinned !== true) throw new Error("expected pinned true");
      }),
      Story.when(UnpinTarget.make({ postId, targetId: t1 })),
      Story.then(post, asked("unpin", [{ index: 0, platformPostId: "status-1" }], 2)),
      standing("Finished", 1),
      Story.then(post, callStarted(2)),
      Story.call(Platform.unpin, { platformPostId: "status-1", part: 0, resumed: false }),
      Story.succeed(Platform.unpin, {}),
      Story.then(
        post,
        callEnded({ _tag: "Unpinned" }, 2),
        TargetUnpinned.make({ targetId: t1, changeId: changeIdOf(t1, 2) }),
      ),
      Story.view(Details, post, (details) => {
        if (details._tag !== "Created") throw new Error("expected created");
        if (details.targets[0]?.pinned !== false) throw new Error("expected pinned false");
      }),
    ),
  );

  it.effect("toggles comments on a published post", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(post, ...onePartPublished),
      as(publisher),
      Story.when(SetCommentsEnabled.make({ postId, targetId: t1, enabled: false })),
      Story.then(
        post,
        asked("commentsEnabled", [{ index: 0, platformPostId: "status-1" }], 1, {
          commentsEnabled: false,
        }),
      ),
      standing("Finished", 1),
      Story.then(post, callStarted(1)),
      Story.call(Platform.setCommentsEnabled, {
        platformPostId: "status-1",
        part: 0,
        resumed: false,
      }),
      Story.succeed(Platform.setCommentsEnabled, { enabled: false }),
      Story.then(
        post,
        callEnded({ _tag: "CommentsUpdated", enabled: false }, 1),
        TargetCommentsUpdated.make({ targetId: t1, changeId, enabled: false }),
      ),
      Story.view(Details, post, (details) => {
        if (details._tag !== "Created") throw new Error("expected created");
        if (details.targets[0]?.commentsEnabled !== false)
          throw new Error("expected commentsEnabled false");
      }),
    ),
  );

  it.effect("updates live metadata and records failure cleanly when unsupported", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(post, ...onePartPublished),
      as(publisher),
      Story.when(
        UpdateTargetMetadata.make({
          postId,
          targetId: t1,
          metadata: { title: "Updated synthetic title", privacy: "unlisted" },
        }),
      ),
      Story.then(
        post,
        asked("metadata", [{ index: 0, platformPostId: "status-1" }], 1, {
          metadata: { title: "Updated synthetic title", privacy: "unlisted" },
        }),
      ),
      standing("Finished", 1),
      Story.then(post, callStarted(1)),
      Story.call(Platform.updateMetadata, {
        platformPostId: "status-1",
        part: 0,
        resumed: false,
      }),
      Story.succeed(Platform.updateMetadata, {}),
      Story.then(
        post,
        callEnded({ _tag: "MetadataUpdated" }, 1),
        TargetMetadataUpdated.make({ targetId: t1, changeId }),
      ),
      Story.when(PinTarget.make({ postId, targetId: t1 })),
      Story.then(post, asked("pin", [{ index: 0, platformPostId: "status-1" }], 2)),
      standing("Finished", 1),
      Story.then(post, callStarted(2)),
      Story.call(Platform.pin, { platformPostId: "status-1", part: 0, resumed: false }),
      Story.fail(Platform.pin, BadRequest.make({ code: "notSupported" })),
      Story.then(
        post,
        callEnded(
          { _tag: "Refused", refusal: "BadRequest", code: "notSupported", retryAfterMillis: null },
          2,
        ),
        ChangeFailed.make({ targetId: t1, changeId: changeIdOf(t1, 2), code: "notSupported" }),
      ),
    ),
  );
});
