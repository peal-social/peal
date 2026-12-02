import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { ApprovalsChosen } from "../src/Approval/ChooseApprovals.command.ts";
import { Settings } from "../src/Approval/Settings.aggregate.ts";
import { type ChangeKind, type ChangeOutcome, changeIdOf, type PartToChange } from "../src/Change/Change.ts";
import { ChangeTarget } from "../src/Change/ChangeTarget.saga.ts";
import { EditTarget } from "../src/Change/EditTarget.command.ts";
import { ChangeCallEnded, ChangeFailed, TargetEdited, TargetRemoved } from "../src/Change/EndChangeCall.command.ts";
import { HoldReleased, ReleaseHold } from "../src/Change/ReleaseHold.command.ts";
import { ChangeCallStarted } from "../src/Change/StartChangeCall.command.ts";
import { EditUnderWay, HoldTaken, RemovalUnderWay, TakeHold } from "../src/Change/TakeHold.command.ts";
import { ChangeRequested, NotChangeable, UnpublishTarget } from "../src/Change/UnpublishTarget.command.ts";
import { CallInFlight, DeletePost } from "../src/Post/DeletePost.command.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import type { Live } from "../src/Post/Target.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { ContentRejected } from "../src/Rules/ContentRejected.rejection.ts";
import { BadRequest } from "../src/Send/BadRequest.rejection.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { PlatformUnavailable } from "../src/Send/PlatformUnavailable.rejection.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import {
  as,
  at,
  author,
  created,
  known,
  post,
  postId,
  scheduled,
  scheduler,
  standing,
  started,
  story,
  t1,
  thread,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const noon = "2026-11-30T12:00:00Z";
const publisher = [...scheduler, "post:publish"];
const changeId = changeIdOf(t1, 1);

const live = (id: string): Live => ({ _tag: "Live", platformPostId: id, permalink: null, keptPrivate: false, thumbnailNotSet: false });

const callOf = (part: number) =>
  new CallStarted({ targetId: t1, round: 1, part, attempt: 1, idempotencyKey: `target-1/1/${part}/1` });

const settledPublished = (id: string, when = noon) =>
  new TargetSettled({
    targetId: t1,
    round: 1,
    settlement: { _tag: "Published", platformPostId: id, permalink: null, keptPrivate: false, thumbnailNotSet: false, publishedAt: at(when) },
  });

// A post of one part, live on Mastodon as `status-1`.
const onePart = [
  created(),
  scheduled(noon),
  started(),
  callOf(0),
  new CallEnded({ targetId: t1, round: 1, part: 0, attempt: 1, outcome: live("status-1"), after: { _tag: "Stop" } }),
  settledPublished("status-1"),
  new PostFinished({ result: "published" }),
];

// A thread of two parts, both live.
const twoParts = [
  created(thread),
  scheduled(noon),
  started(),
  callOf(0),
  new CallEnded({ targetId: t1, round: 1, part: 0, attempt: 1, outcome: live("status-1"), after: { _tag: "Next", part: 1, delaySeconds: 60 } }),
  callOf(1),
  new CallEnded({ targetId: t1, round: 1, part: 1, attempt: 1, outcome: live("status-2"), after: { _tag: "Stop" } }),
  settledPublished("status-1"),
  new PostFinished({ result: "published" }),
];

const asked = (kind: ChangeKind, parts: ReadonlyArray<PartToChange>, n = 1, part: number | null = null, text: string | null = null) =>
  new ChangeRequested({ targetId: t1, changeId: changeIdOf(t1, n), kind, part, text, parts, requestedBy: author });

const callStarted = (part = 0, attempt = 1, n = 1) => new ChangeCallStarted({ targetId: t1, changeId: changeIdOf(t1, n), part, attempt });

const callEnded = (outcome: ChangeOutcome, after: ChangeCallEnded["after"], part = 0, attempt = 1, n = 1) =>
  new ChangeCallEnded({ targetId: t1, changeId: changeIdOf(t1, n), part, attempt, outcome, after });

const unpublish = new UnpublishTarget({ postId, targetId: t1 });

describe("deleting a post from its platform", () => {
  it.effect("the change is recorded before any call, then the post is deleted there and stays published, removed", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(post, ...onePart),
      as(publisher),
      Story.when(unpublish),
      Story.then(post, asked("unpublish", [{ index: 0, platformPostId: "status-1" }])),
      standing("Finished", 1),
      Story.then(post, callStarted()),
      Story.call(Platform.remove, { platformPostId: "status-1", part: 0, resumed: false }),
      Story.succeed(Platform.remove, { alreadyGone: false }),
      Story.then(
        post,
        callEnded({ _tag: "Removed", alreadyGone: false }, { _tag: "Stop" }),
        new TargetRemoved({ targetId: t1, changeId, alreadyGone: false }),
      ),
      Story.saga(ChangeTarget, changeId, { _tag: "Completed", result: undefined }),
      Story.when(unpublish),
      Story.rejected(new NotChangeable({ reason: "alreadyRemoved" })),
    ),
  );

  it.effect("a thread is deleted the last part first, so one that stops midway still reads from its start", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(post, ...twoParts),
      as(publisher),
      Story.when(unpublish),
      Story.then(
        post,
        asked("unpublish", [
          { index: 1, platformPostId: "status-2" },
          { index: 0, platformPostId: "status-1" },
        ]),
      ),
      Story.then(post, callStarted(1)),
      Story.call(Platform.remove, { platformPostId: "status-2", part: 1 }),
      Story.succeed(Platform.remove, { alreadyGone: true }),
      Story.then(post, callEnded({ _tag: "Removed", alreadyGone: true }, { _tag: "Next" }, 1)),
      Story.then(post, callStarted(0)),
      Story.call(Platform.remove, { platformPostId: "status-1", part: 0 }),
      Story.succeed(Platform.remove, { alreadyGone: false }),
      Story.then(
        post,
        callEnded({ _tag: "Removed", alreadyGone: false }, { _tag: "Stop" }),
        new TargetRemoved({ targetId: t1, changeId, alreadyGone: true }),
      ),
    ),
  );

  it.effect("an outage is tried again after the policy's wait: deleting is safe to repeat", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(post, ...onePart),
      as(publisher),
      Story.when(unpublish),
      Story.then(post, asked("unpublish", [{ index: 0, platformPostId: "status-1" }]), callStarted()),
      Story.call(Platform.remove, { attempt: 1 }),
      Story.fail(Platform.remove, new PlatformUnavailable({ code: null })),
      Story.then(
        post,
        callEnded({ _tag: "Refused", refusal: "PlatformUnavailable", code: null, retryAfterMillis: null }, { _tag: "Retry", delayMillis: 60_000 }),
      ),
      Story.advance("1 minute"),
      Story.then(post, callStarted(0, 2)),
      Story.call(Platform.remove, { attempt: 2 }),
      Story.succeed(Platform.remove, { alreadyGone: false }),
      Story.then(
        post,
        callEnded({ _tag: "Removed", alreadyGone: false }, { _tag: "Stop" }, 0, 2),
        new TargetRemoved({ targetId: t1, changeId, alreadyGone: false }),
      ),
    ),
  );

  it.effect("a refusal ends the change with its code; asking again takes up the parts left", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(post, ...twoParts),
      as(publisher),
      Story.when(unpublish),
      Story.then(
        post,
        asked("unpublish", [
          { index: 1, platformPostId: "status-2" },
          { index: 0, platformPostId: "status-1" },
        ]),
        callStarted(1),
      ),
      Story.call(Platform.remove, { part: 1 }),
      Story.succeed(Platform.remove, { alreadyGone: false }),
      Story.then(post, callEnded({ _tag: "Removed", alreadyGone: false }, { _tag: "Next" }, 1), callStarted(0)),
      Story.call(Platform.remove, { part: 0 }),
      Story.fail(Platform.remove, new BadRequest({ code: "forbidden" })),
      Story.then(
        post,
        callEnded({ _tag: "Refused", refusal: "BadRequest", code: "forbidden", retryAfterMillis: null }, { _tag: "Stop" }),
        new ChangeFailed({ targetId: t1, changeId, code: "forbidden" }),
      ),
      Story.when(unpublish),
      Story.then(post, asked("unpublish", [{ index: 0, platformPostId: "status-1" }], 2), callStarted(0, 1, 2)),
      Story.call(Platform.remove, { part: 0, changeId: changeIdOf(t1, 2) }),
      Story.succeed(Platform.remove, { alreadyGone: false }),
      Story.then(
        post,
        callEnded({ _tag: "Removed", alreadyGone: false }, { _tag: "Stop" }, 0, 1, 2),
        new TargetRemoved({ targetId: t1, changeId: changeIdOf(t1, 2), alreadyGone: false }),
      ),
    ),
  );

  it.effect("a call a run began and never saw end is made again as a resumption, never as a first call", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(post, ...onePart, asked("unpublish", [{ index: 0, platformPostId: "status-1" }]), callStarted()),
      Story.start(ChangeTarget, changeId, { postId, targetId: t1, changeId }),
      Story.call(Platform.remove, { attempt: 1, resumed: true }),
      Story.succeed(Platform.remove, { alreadyGone: false }),
      Story.then(
        post,
        callEnded({ _tag: "Removed", alreadyGone: false }, { _tag: "Stop" }),
        new TargetRemoved({ targetId: t1, changeId, alreadyGone: false }),
      ),
    ),
  );

  it.effect("a post deleted from Peal waits while a call of a change is in flight", () =>
    story(
      Story.given(post, ...onePart, asked("unpublish", [{ index: 0, platformPostId: "status-1" }]), callStarted()),
      as(scheduler),
      Story.when(new DeletePost({ postId })),
      Story.rejected(new CallInFlight()),
    ),
  );
});

describe("what keeps a live post from changing", () => {
  it.effect("a post not live there is not changed", () =>
    story(
      Story.given(post, created(), scheduled(noon)),
      as(publisher),
      Story.when(unpublish),
      Story.rejected(new NotChangeable({ reason: "notPublished" })),
    ),
  );

  it.effect("another change under way", () =>
    story(
      Story.given(post, ...onePart, asked("unpublish", [{ index: 0, platformPostId: "status-1" }])),
      as(publisher),
      Story.when(unpublish),
      Story.rejected(new NotChangeable({ reason: "changeInProgress" })),
    ),
  );

  it.effect("a part confirmed by hand without an id", () =>
    story(
      Story.given(
        post,
        created(),
        scheduled(noon),
        started(),
        callOf(0),
        new CallEnded({
          targetId: t1,
          round: 1,
          part: 0,
          attempt: 1,
          outcome: { _tag: "Unknown", reason: "noResponse" },
          after: { _tag: "Stop" },
        }),
        new TargetSettled({
          targetId: t1,
          round: 1,
          settlement: { _tag: "Published", platformPostId: null, permalink: null, keptPrivate: false, thumbnailNotSet: false, publishedAt: at(noon) },
        }),
      ),
      as(publisher),
      Story.when(unpublish),
      Story.rejected(new NotChangeable({ reason: "noPlatformId" })),
    ),
  );

  it.effect("a member who may not publish, and staff acting as a member, change nothing live", () =>
    story(
      Story.given(post, ...onePart),
      as(scheduler),
      Story.when(unpublish),
      Story.rejected(new MissingPermission({ permission: "post:publish" })),
      as(publisher, "user-of-ws-1", { _tag: "Session", impersonatedBy: UserId.make("staff-1"), secondFactor: true }),
      Story.when(unpublish),
      Story.rejected(new MissingPermission({ permission: "post:publish" })),
    ),
  );
});

describe("a boost's hold", () => {
  it.effect("while a boost holds the post, it is neither deleted nor edited; let go, it may be", () =>
    story(
      Story.given(post, ...onePart),
      Story.when(new TakeHold({ postId, holdId: "boost-1" })),
      Story.then(post, new HoldTaken({ holdId: "boost-1" })),
      Story.when(new TakeHold({ postId, holdId: "boost-1" })),
      Story.then(post),
      as(publisher),
      Story.when(unpublish),
      Story.rejected(new NotChangeable({ reason: "boostRunning" })),
      known(),
      Story.when(new EditTarget({ postId, workspaceId: ws, targetId: t1, part: 0, text: "Edited" })),
      Story.rejected(new NotChangeable({ reason: "boostRunning" })),
      Story.when(new ReleaseHold({ postId, holdId: "boost-1" })),
      Story.then(post, new HoldReleased({ holdId: "boost-1" })),
      Story.when(new ReleaseHold({ postId, holdId: "boost-1" })),
      Story.then(post),
    ),
  );

  it.effect("no boost holds a post being deleted from its platform", () =>
    story(
      Story.given(post, ...onePart, asked("unpublish", [{ index: 0, platformPostId: "status-1" }])),
      Story.when(new TakeHold({ postId, holdId: "boost-1" })),
      Story.rejected(new RemovalUnderWay()),
    ),
  );

  it.effect("no boost holds a post whose edit on its platform is under way, so the edit never goes out while held", () =>
    story(
      Story.given(post, ...onePart, asked("edit", [{ index: 0, platformPostId: "status-1" }], 1, 0, "Corrected text")),
      Story.when(new TakeHold({ postId, holdId: "boost-1" })),
      Story.rejected(new EditUnderWay()),
    ),
  );

  it.effect("once the edit is through, a boost holds the post", () =>
    story(
      Story.given(
        post,
        ...onePart,
        asked("edit", [{ index: 0, platformPostId: "status-1" }], 1, 0, "Corrected text"),
        callStarted(),
        callEnded({ _tag: "Edited" }, { _tag: "Stop" }),
        new TargetEdited({ targetId: t1, changeId, part: 0, text: "Corrected text" }),
      ),
      Story.when(new TakeHold({ postId, holdId: "boost-1" })),
      Story.then(post, new HoldTaken({ holdId: "boost-1" })),
    ),
  );
});

describe("editing a live post", () => {
  const edit = (text: string) => new EditTarget({ postId, workspaceId: ws, targetId: t1, part: 0, text });

  it.effect("the part's text is replaced there, and becomes its own on that social account", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(post, ...onePart),
      as(publisher),
      known(),
      Story.when(edit("Corrected text")),
      Story.then(post, asked("edit", [{ index: 0, platformPostId: "status-1" }], 1, 0, "Corrected text"), callStarted()),
      Story.call(Platform.edit, { platformPostId: "status-1", part: 0, resumed: false }),
      Story.succeed(Platform.edit, {}),
      Story.then(
        post,
        callEnded({ _tag: "Edited" }, { _tag: "Stop" }),
        new TargetEdited({ targetId: t1, changeId, part: 0, text: "Corrected text" }),
      ),
    ),
  );

  it.effect("the text is held to what the platform takes, as scheduling holds it", () =>
    story(
      Story.given(post, ...onePart),
      as(publisher),
      known(),
      Story.when(edit("a".repeat(501))),
      Story.rejected(
        new ContentRejected({
          violations: [{ _tag: "textTooLong", socialAccountId: created().targets[0]!.socialAccountId, platform: "mastodon", length: 501, maximum: 500, unit: "codePoints" }],
        }),
      ),
    ),
  );

  it.effect("where the member's posts wait for an approval, no edit goes out unreviewed", () =>
    story(
      Story.given(Settings.ref(ws), new ApprovalsChosen({ approvals: "always" })),
      Story.given(post, ...onePart),
      as(publisher),
      known(),
      Story.when(edit("Unreviewed words")),
      Story.rejected(new NotChangeable({ reason: "approvalRequired" })),
    ),
  );

  it.effect("a part that is not live there has no id to edit", () =>
    story(
      Story.given(post, ...onePart),
      as(publisher),
      known(),
      Story.when(new EditTarget({ postId, workspaceId: ws, targetId: t1, part: 1, text: "A reply" })),
      Story.rejected(new NotChangeable({ reason: "noPlatformId" })),
    ),
  );
});
