import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { CancelPost, PostCancelled } from "../src/Post/CancelPost.command.ts";
import { ConfirmTarget } from "../src/Post/ConfirmTarget.command.ts";
import { CreatePost, DuplicateSocialAccount, PostExists } from "../src/Post/CreatePost.command.ts";
import { DeletePost, PostDeleted } from "../src/Post/DeletePost.command.ts";
import { Details } from "../src/Post/Details.view.ts";
import { EditPost, PostEdited } from "../src/Post/EditPost.command.ts";
import { InvalidTransition } from "../src/Post/InvalidTransition.rejection.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { PostNotFound } from "../src/Post/PostNotFound.rejection.ts";
import { RetryTarget, TargetNotFound, TargetRetried } from "../src/Post/RetryTarget.command.ts";
import { PostMissed } from "../src/Post/StartPublishing.command.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { PostUnscheduled, UnschedulePost } from "../src/Post/UnschedulePost.command.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import { TokenExpired } from "../src/Send/TokenExpired.rejection.ts";
import {
  as,
  bluesky,
  contributor,
  created,
  hello,
  known,
  mastodon,
  november,
  oneTarget,
  post,
  postId,
  scheduled,
  scheduler,
  story,
  t1,
  text,
  twoTargets,
  ws,
  standing,
} from "./fixtures.ts";

const fingerprints = Fingerprints.ref(mastodon);
const ten = "2026-11-30T10:00:00Z";
const waitingAtTen = [
  Story.clock("2026-11-30T09:00:00Z"),
  Story.given(post, created(), scheduled(ten)),
  as(scheduler),
] as const;
const freedMonth = { slot: null, month: november };

describe("writing a draft", () => {
  it.effect("a member writes one target per social account", () =>
    story(
      as(contributor),
      known(),
      Story.when(CreatePost.make({ postId, workspaceId: ws, content: hello, targets: twoTargets })),
      Story.then(post, created(hello, twoTargets)),
      Story.replied({ status: "Draft" as const, revision: 0, signed: false }),
      Story.view(Details, post, { _tag: "Created", status: { _tag: "Draft" } }),
    ),
  );

  it.effect("an id already used, a social account named twice, or no post:create is refused", () =>
    story(
      Story.given(post, created()),
      as(contributor),
      known(),
      Story.when(CreatePost.make({ postId, workspaceId: ws, content: hello, targets: oneTarget })),
      Story.rejected(PostExists.make({ postId })),
      as(["post:read"]),
      known(),
      Story.when(CreatePost.make({ postId, workspaceId: ws, content: hello, targets: oneTarget })),
      Story.rejected(MissingPermission.make({ permission: "post:create" })),
    ),
  );

  it.effect("a social account named twice is refused", () =>
    story(
      as(contributor),
      known(),
      Story.when(
        CreatePost.make({
          postId,
          workspaceId: ws,
          content: hello,
          targets: [
            { targetId: t1, socialAccountId: mastodon },
            { targetId: PostTargetId.make("target-9"), socialAccountId: mastodon },
          ],
        }),
      ),
      Story.rejected(DuplicateSocialAccount.make()),
    ),
  );

  it.effect("a draft changes; a post with a time does not", () =>
    story(
      Story.given(post, created()),
      as(contributor),
      Story.when(
        EditPost.make({
          postId,
          content: text("Changed"),
          targets: [{ targetId: t1, socialAccountId: bluesky }],
        }),
      ),
      Story.then(
        post,
        PostEdited.make({
          content: text("Changed"),
          targets: [{ targetId: t1, socialAccountId: bluesky }],
        }),
      ),
      Story.given(post, scheduled(ten)),
      Story.when(EditPost.make({ postId, content: hello, targets: oneTarget })),
      Story.rejected(InvalidTransition.make({ status: "Scheduled", action: "edit" })),
    ),
  );
});

describe("taking a post back", () => {
  it.effect(
    "back to draft: its deadline does nothing, its month and fingerprint are given back",
    () =>
      story(
        ...waitingAtTen,
        Story.when(UnschedulePost.make({ postId })),
        Story.then(post, PostUnscheduled.make({ revision: 2, freed: freedMonth })),
        standing("Draft", 2),
        Story.call(Allowance.release, {
          claimId: "post-1@2026-11",
          workspaceId: ws,
          month: november,
        }),
        Story.succeed(Allowance.release, undefined),
        Story.then(fingerprints),
        Story.clock(ten),
        Story.then(post),
      ),
  );

  it.effect("a draft stays a draft, and nothing is recorded", () =>
    story(
      Story.given(post, created()),
      as(scheduler),
      Story.when(UnschedulePost.make({ postId })),
      Story.then(post),
      standing("Draft", 0),
    ),
  );

  it.effect("cancelled before its time, nothing is sent and every target is cancelled", () =>
    story(
      ...waitingAtTen,
      Story.when(CancelPost.make({ postId })),
      Story.then(post, PostCancelled.make({ freed: freedMonth })),
      standing("Cancelled", 1),
      Story.call(Allowance.release, { claimId: "post-1@2026-11" }),
      Story.succeed(Allowance.release, undefined),
      Story.then(fingerprints),
      Story.clock(ten),
      Story.then(post),
      Story.state(post, (state) => {
        assert.strictEqual(state._tag === "Created" && state.targets[0]?.status._tag, "Cancelled");
      }),
    ),
  );

  it.effect("a finished post is not cancelled", () =>
    story(
      Story.clock("2026-11-30T11:30:00Z"),
      Story.given(post, created(), scheduled(ten), PostMissed.make({ revision: 1 })),
      as(scheduler),
      Story.when(CancelPost.make({ postId })),
      Story.rejected(InvalidTransition.make({ status: "Finished", action: "cancel" })),
    ),
  );

  it.effect("a member without post:schedule does not take a scheduled post back", () =>
    story(
      Story.given(post, created(), scheduled(ten)),
      as(contributor),
      Story.when(UnschedulePost.make({ postId })),
      Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
      Story.when(CancelPost.make({ postId })),
      Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
    ),
  );
});

describe("deleting a post", () => {
  it.effect("a draft is deleted; the views no longer find it", () =>
    story(
      Story.given(post, created()),
      as(scheduler),
      Story.when(DeletePost.make({ postId })),
      Story.then(post, PostDeleted.make()),
      standing("Deleted", 0),
      Story.when(DeletePost.make({ postId })),
      Story.rejected(PostNotFound.make({ postId })),
    ),
  );

  it.effect("a post with a time is cancelled first; a finished one is deleted from Peal only", () =>
    story(
      Story.clock("2026-11-30T11:30:00Z"),
      Story.given(post, created(), scheduled(ten)),
      as(scheduler),
      Story.when(DeletePost.make({ postId })),
      Story.rejected(InvalidTransition.make({ status: "Scheduled", action: "delete" })),
      Story.given(post, PostMissed.make({ revision: 1 })),
      Story.when(DeletePost.make({ postId })),
      Story.then(post, PostDeleted.make()),
    ),
  );

  it.effect("its author deletes a draft with post:update alone", () =>
    story(
      Story.given(post, created()),
      as(contributor),
      Story.when(DeletePost.make({ postId })),
      Story.then(post, PostDeleted.make()),
    ),
  );
});

describe("retrying and confirming", () => {
  it.effect("only a target that did not go out is retried or confirmed", () =>
    story(
      ...waitingAtTen,
      Story.when(RetryTarget.make({ postId, targetId: t1 })),
      Story.rejected(InvalidTransition.make({ status: "Pending", action: "retry" })),
      Story.when(RetryTarget.make({ postId, targetId: PostTargetId.make("target-9") })),
      Story.rejected(TargetNotFound.make({ targetId: PostTargetId.make("target-9") })),
      Story.when(
        ConfirmTarget.make({
          postId,
          targetId: t1,
          found: true,
          platformPostId: null,
          permalink: null,
        }),
      ),
      Story.rejected(InvalidTransition.make({ status: "Pending", action: "confirm" })),
    ),
  );

  it.effect("a missed target can be retried: it sends now", () =>
    story(
      Story.clock("2026-11-30T11:30:00Z"),
      Story.given(post, created(), scheduled(ten), PostMissed.make({ revision: 1 })),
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
      standing("Publishing", 1),
      Story.call(Platform.publish, { idempotencyKey: "target-1/2/0/1" }),
      Story.fail(Platform.publish, TokenExpired.make()),
      Story.then(
        post,
        CallEnded.make({
          targetId: t1,
          round: 2,
          part: 0,
          attempt: 1,
          outcome: { _tag: "Refused", refusal: "TokenExpired", code: null, retryAfterMillis: null },
          after: { _tag: "Stop" },
        }),
        TargetSettled.make({
          targetId: t1,
          round: 2,
          settlement: { _tag: "Failed", reason: "tokenExpired", code: null },
        }),
        PostFinished.make({ result: "failed" }),
      ),
    ),
  );
});
