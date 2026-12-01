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
import { PostNotFound } from "../src/Post/PostNotFound.rejection.ts";
import { RetryTarget, TargetNotFound, TargetRetried } from "../src/Post/RetryTarget.command.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import { TokenExpired } from "../src/Send/TokenExpired.rejection.ts";
import { PostMissed } from "../src/Post/StartPublishing.command.ts";
import { PostUnscheduled, UnschedulePost } from "../src/Post/UnschedulePost.command.ts";
import { Platform } from "../src/Send/Platform.external.ts";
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
const waitingAtTen = [Story.clock("2026-11-30T09:00:00Z"), Story.given(post, created(), scheduled(ten)), as(scheduler)] as const;
const freedMonth = { slot: null, month: november };

describe("writing a draft", () => {
  it.effect("a member writes one target per social account", () =>
    story(
      as(contributor),
      known(),
      Story.when(new CreatePost({ postId, workspaceId: ws, content: hello, targets: twoTargets })),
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
      Story.when(new CreatePost({ postId, workspaceId: ws, content: hello, targets: oneTarget })),
      Story.rejected(new PostExists({ postId })),
      as(["post:read"]),
      known(),
      Story.when(new CreatePost({ postId, workspaceId: ws, content: hello, targets: oneTarget })),
      Story.rejected(new MissingPermission({ permission: "post:create" })),
    ),
  );

  it.effect("a social account named twice is refused", () =>
    story(
      as(contributor),
      known(),
      Story.when(
        new CreatePost({
          postId,
          workspaceId: ws,
          content: hello,
          targets: [
            { targetId: t1, socialAccountId: mastodon },
            { targetId: PostTargetId.make("target-9"), socialAccountId: mastodon },
          ],
        }),
      ),
      Story.rejected(new DuplicateSocialAccount()),
    ),
  );

  it.effect("a draft changes; a post with a time does not", () =>
    story(
      Story.given(post, created()),
      as(contributor),
      Story.when(new EditPost({ postId, content: text("Changed"), targets: [{ targetId: t1, socialAccountId: bluesky }] })),
      Story.then(post, new PostEdited({ content: text("Changed"), targets: [{ targetId: t1, socialAccountId: bluesky }] })),
      Story.given(post, scheduled(ten)),
      Story.when(new EditPost({ postId, content: hello, targets: oneTarget })),
      Story.rejected(new InvalidTransition({ status: "Scheduled", action: "edit" })),
    ),
  );
});

describe("taking a post back", () => {
  it.effect("back to draft: its deadline does nothing, its month and fingerprint are given back", () =>
    story(
      ...waitingAtTen,
      Story.when(new UnschedulePost({ postId })),
      Story.then(post, new PostUnscheduled({ revision: 2, freed: freedMonth })),
      standing("Draft", 2),
      Story.call(Allowance.release, { claimId: "post-1@2026-11", workspaceId: ws, month: november }),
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
      Story.when(new UnschedulePost({ postId })),
      Story.then(post),
      standing("Draft", 0),
    ),
  );

  it.effect("cancelled before its time, nothing is sent and every target is cancelled", () =>
    story(
      ...waitingAtTen,
      Story.when(new CancelPost({ postId })),
      Story.then(post, new PostCancelled({ freed: freedMonth })),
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
      Story.given(post, created(), scheduled(ten), new PostMissed({ revision: 1 })),
      as(scheduler),
      Story.when(new CancelPost({ postId })),
      Story.rejected(new InvalidTransition({ status: "Finished", action: "cancel" })),
    ),
  );

  it.effect("a member without post:schedule does not take a scheduled post back", () =>
    story(
      Story.given(post, created(), scheduled(ten)),
      as(contributor),
      Story.when(new UnschedulePost({ postId })),
      Story.rejected(new MissingPermission({ permission: "post:schedule" })),
      Story.when(new CancelPost({ postId })),
      Story.rejected(new MissingPermission({ permission: "post:schedule" })),
    ),
  );
});

describe("deleting a post", () => {
  it.effect("a draft is deleted; the views no longer find it", () =>
    story(
      Story.given(post, created()),
      as(scheduler),
      Story.when(new DeletePost({ postId })),
      Story.then(post, new PostDeleted()),
      standing("Deleted", 0),
      Story.when(new DeletePost({ postId })),
      Story.rejected(new PostNotFound({ postId })),
    ),
  );

  it.effect("a post with a time is cancelled first; a finished one is deleted from Peal only", () =>
    story(
      Story.clock("2026-11-30T11:30:00Z"),
      Story.given(post, created(), scheduled(ten)),
      as(scheduler),
      Story.when(new DeletePost({ postId })),
      Story.rejected(new InvalidTransition({ status: "Scheduled", action: "delete" })),
      Story.given(post, new PostMissed({ revision: 1 })),
      Story.when(new DeletePost({ postId })),
      Story.then(post, new PostDeleted()),
    ),
  );

  it.effect("its author deletes a draft with post:update alone", () =>
    story(
      Story.given(post, created()),
      as(contributor),
      Story.when(new DeletePost({ postId })),
      Story.then(post, new PostDeleted()),
    ),
  );
});

describe("retrying and confirming", () => {
  it.effect("only a target that did not go out is retried or confirmed", () =>
    story(
      ...waitingAtTen,
      Story.when(new RetryTarget({ postId, targetId: t1 })),
      Story.rejected(new InvalidTransition({ status: "Pending", action: "retry" })),
      Story.when(new RetryTarget({ postId, targetId: PostTargetId.make("target-9") })),
      Story.rejected(new TargetNotFound({ targetId: PostTargetId.make("target-9") })),
      Story.when(new ConfirmTarget({ postId, targetId: t1, found: true, platformPostId: null, permalink: null })),
      Story.rejected(new InvalidTransition({ status: "Pending", action: "confirm" })),
    ),
  );

  it.effect("a missed target can be retried: it sends now", () =>
    story(
      Story.clock("2026-11-30T11:30:00Z"),
      Story.given(post, created(), scheduled(ten), new PostMissed({ revision: 1 })),
      as(scheduler),
      Story.when(new RetryTarget({ postId, targetId: t1 })),
      Story.then(
        post,
        new TargetRetried({ targetId: t1, round: 2 }),
        new CallStarted({ targetId: t1, round: 2, part: 0, attempt: 1, idempotencyKey: "target-1/2/0/1" }),
      ),
      standing("Publishing", 1),
      Story.call(Platform.publish, { idempotencyKey: "target-1/2/0/1" }),
      Story.fail(Platform.publish, new TokenExpired()),
      Story.then(
        post,
        new CallEnded({
          targetId: t1,
          round: 2,
          part: 0,
          attempt: 1,
          outcome: { _tag: "Refused", refusal: "TokenExpired", code: null, retryAfterMillis: null },
          after: { _tag: "Stop" },
        }),
        new TargetSettled({ targetId: t1, round: 2, settlement: { _tag: "Failed", reason: "tokenExpired", code: null } }),
        new PostFinished({ result: "failed" }),
      ),
    ),
  );
});

