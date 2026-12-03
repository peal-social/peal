import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { CancelPost, PostCancelled } from "../src/Post/CancelPost.command.ts";
import { ConfirmTarget } from "../src/Post/ConfirmTarget.command.ts";
import { CallInFlight, DeletePost, PostDeleted } from "../src/Post/DeletePost.command.ts";
import { PostFinished } from "../src/Post/PostFinished.event.ts";
import { RetryTarget, TargetRetried } from "../src/Post/RetryTarget.command.ts";
import { PostMissed, StartPublishing } from "../src/Post/StartPublishing.command.ts";
import type { Live, Outcome, Settlement } from "../src/Post/Target.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { BadRequest } from "../src/Send/BadRequest.rejection.ts";
import { CallDispatched, DispatchCall } from "../src/Send/DispatchCall.command.ts";
import { CallEnded } from "../src/Send/EndCall.command.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { PlatformUnavailable } from "../src/Send/PlatformUnavailable.rejection.ts";
import { RateLimited } from "../src/Send/RateLimited.rejection.ts";
import { SendTarget } from "../src/Send/SendTarget.saga.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import { TokenExpired } from "../src/Send/TokenExpired.rejection.ts";
import {
  as,
  at,
  bluesky,
  created,
  mastodon,
  post,
  postId,
  round,
  scheduled,
  scheduler,
  started,
  story,
  t1,
  t2,
  thread,
  twoTargets,
  standing,
} from "./fixtures.ts";

const noon = "2026-11-30T12:00:00Z";

const live = (
  id = "status-1",
  permalink: string | null = `https://social.example/@peal/${id}`,
): Live => ({
  _tag: "Live",
  platformPostId: id,
  permalink,
  keptPrivate: false,
  thumbnailNotSet: false,
});

const keyOf = (part = 0, attempt = 1, targetId = t1, n = 1) =>
  `${targetId}/${n}/${part}/${attempt}`;

const callStarted = (part = 0, attempt = 1, targetId = t1, n = 1) =>
  CallStarted.make({
    targetId,
    round: n,
    part,
    attempt,
    idempotencyKey: keyOf(part, attempt, targetId, n),
  });

const callDispatched = (part = 0, attempt = 1, targetId = t1, n = 1) =>
  CallDispatched.make({ targetId, round: n, part, attempt });

const notSent: Outcome = {
  _tag: "Refused",
  refusal: "PlatformUnavailable",
  code: "notSent",
  retryAfterMillis: null,
};

const callEnded = (
  outcome: Outcome,
  after: CallEnded["after"],
  part = 0,
  attempt = 1,
  targetId = t1,
  n = 1,
) => CallEnded.make({ targetId, round: n, part, attempt, outcome, after });

const settled = (settlement: Settlement, targetId = t1, n = 1) =>
  TargetSettled.make({ targetId, round: n, settlement });

const published = (
  when: string,
  id = "status-1",
  permalink: string | null = `https://social.example/@peal/${id}`,
  n = 1,
) =>
  settled(
    {
      _tag: "Published",
      platformPostId: id,
      permalink,
      keptPrivate: false,
      thumbnailNotSet: false,
      publishedAt: at(when),
    },
    t1,
    n,
  );

const refusedAs = (
  refusal: "PlatformUnavailable" | "RateLimited" | "TokenExpired" | "MediaRejected" | "BadRequest",
  code: string | null = null,
  retryAfterMillis: number | null = null,
): Outcome => ({
  _tag: "Refused",
  refusal,
  code,
  retryAfterMillis,
});

// A post of one part, due at noon, whose time came: what a crash leaves.
const due = [Story.clock(noon), Story.given(post, created(), scheduled(noon), started())] as const;

// Run the round's saga again, as the engine does after a restart.
const runAgain = Story.start(SendTarget, round(), { postId, targetId: t1, round: 1 });

describe("one call, recorded before it leaves and when it ends", () => {
  it.effect("a refusal is tried again after the policy's wait, under a new attempt and key", () =>
    story(
      ...due,
      runAgain,
      Story.then(post, callStarted()),
      Story.call(Platform.publish, { idempotencyKey: keyOf() }),
      Story.fail(Platform.publish, PlatformUnavailable.make({ code: null })),
      Story.then(
        post,
        callEnded(refusedAs("PlatformUnavailable"), { _tag: "Retry", delayMillis: 60_000 }),
      ),
      Story.advance("59 seconds"),
      Story.then(post),
      Story.advance("1 second"),
      Story.then(post, callStarted(0, 2)),
      Story.call(Platform.publish, { idempotencyKey: keyOf(0, 2) }),
      Story.succeed(Platform.publish, live()),
      Story.then(
        post,
        callEnded(live(), { _tag: "Stop" }, 0, 2),
        published("2026-11-30T12:01:00Z"),
        PostFinished.make({ result: "published" }),
      ),
      Story.saga(SendTarget, round(), { _tag: "Completed", result: undefined }),
    ),
  );

  it.effect("a rate limit waits as long as the platform asked", () =>
    story(
      ...due,
      runAgain,
      Story.then(post, callStarted()),
      Story.call(Platform.publish, {}),
      Story.fail(Platform.publish, RateLimited.make({ code: null, retryAfterMillis: 300000 })),
      Story.then(
        post,
        callEnded(refusedAs("RateLimited", null, 300_000), { _tag: "Retry", delayMillis: 300_000 }),
      ),
      Story.advance("5 minutes"),
      Story.then(post, callStarted(0, 2)),
      Story.call(Platform.publish, { idempotencyKey: keyOf(0, 2) }),
      Story.succeed(Platform.publish, live()),
      Story.then(
        post,
        callEnded(live(), { _tag: "Stop" }, 0, 2),
        published("2026-11-30T12:05:00Z"),
        PostFinished.make({ result: "published" }),
      ),
    ),
  );

  it.effect(
    "a refused token fails the target at once: the social account must be reconnected",
    () =>
      story(
        ...due,
        runAgain,
        Story.then(post, callStarted()),
        Story.call(Platform.publish, {}),
        Story.fail(Platform.publish, TokenExpired.make()),
        Story.then(
          post,
          callEnded(refusedAs("TokenExpired"), { _tag: "Stop" }),
          settled({ _tag: "Failed", reason: "tokenExpired", code: null }),
          PostFinished.make({ result: "failed" }),
        ),
      ),
  );

  it.effect("a refusal Peal made itself keeps its own reason", () =>
    story(
      ...due,
      runAgain,
      Story.then(post, callStarted()),
      Story.call(Platform.publish, {}),
      Story.fail(Platform.publish, BadRequest.make({ code: "socialAccountDisconnected" })),
      Story.then(
        post,
        callEnded(refusedAs("BadRequest", "socialAccountDisconnected"), { _tag: "Stop" }),
        settled({
          _tag: "Failed",
          reason: "socialAccountDisconnected",
          code: "socialAccountDisconnected",
        }),
        PostFinished.make({ result: "failed" }),
      ),
    ),
  );

  it.effect("an unknown outcome is unconfirmed and never sent again", () =>
    story(
      ...due,
      runAgain,
      Story.then(post, callStarted()),
      Story.call(Platform.publish, {}),
      Story.succeed(Platform.publish, { _tag: "Unknown", reason: "noResponse" }),
      Story.then(
        post,
        callEnded({ _tag: "Unknown", reason: "noResponse" }, { _tag: "Stop" }),
        settled({ _tag: "Unconfirmed", reason: "noResponse", attemptedAt: at(noon) }),
        PostFinished.make({ result: "unconfirmed" }),
      ),
      Story.advance("1 day"),
      Story.then(post),
      Story.saga(SendTarget, round(), { _tag: "Completed", result: undefined }),
    ),
  );

  it.effect(
    "an adapter that breaks during the call leaves the target unconfirmed: the request may have left",
    () =>
      story(
        ...due,
        runAgain,
        Story.then(post, callStarted()),
        Story.call(Platform.publish, {}),
        Story.die(Platform.publish, new Error("socket closed")),
        Story.then(
          post,
          callEnded({ _tag: "Unknown", reason: "adapterFailure" }, { _tag: "Stop" }),
          settled({ _tag: "Unconfirmed", reason: "adapterFailure", attemptedAt: at(noon) }),
          PostFinished.make({ result: "unconfirmed" }),
        ),
      ),
  );
});

describe("a run that stops at any point never sends twice", () => {
  it.effect("stopped before the call was recorded: nothing went out, so it is sent", () =>
    story(
      ...due,
      runAgain,
      Story.then(post, callStarted()),
      Story.call(Platform.publish, { idempotencyKey: keyOf() }),
      Story.succeed(Platform.publish, live()),
      Story.then(
        post,
        callEnded(live(), { _tag: "Stop" }),
        published(noon),
        PostFinished.make({ result: "published" }),
      ),
    ),
  );

  it.effect(
    "stopped after its request left: it is looked up on the platform, never published again",
    () =>
      story(
        ...due,
        Story.given(post, callStarted(), callDispatched()),
        runAgain,
        Story.call(Platform.resume, { idempotencyKey: keyOf(), startedAt: at(noon) }),
        Story.succeed(Platform.resume, live()),
        Story.then(
          post,
          callEnded(live(), { _tag: "Stop" }),
          published(noon),
          PostFinished.make({ result: "published" }),
        ),
      ),
  );

  it.effect("the platform answered and the answer was lost: found, it is recorded as live", () =>
    story(
      ...due,
      Story.given(post, callStarted(), callDispatched()),
      Story.advance("10 minutes"),
      runAgain,
      Story.call(Platform.resume, { idempotencyKey: keyOf() }),
      Story.succeed(Platform.resume, live("status-9")),
      Story.then(
        post,
        callEnded(live("status-9"), { _tag: "Stop" }),
        published("2026-11-30T12:10:00Z", "status-9"),
        PostFinished.make({ result: "published" }),
      ),
    ),
  );

  it.effect(
    "the platform answered and the answer was lost: not found for sure, it stays unconfirmed for a person",
    () =>
      story(
        ...due,
        Story.given(post, callStarted(), callDispatched()),
        runAgain,
        Story.call(Platform.resume, { idempotencyKey: keyOf() }),
        Story.succeed(Platform.resume, { _tag: "Unknown", reason: "interrupted" }),
        Story.then(
          post,
          callEnded({ _tag: "Unknown", reason: "interrupted" }, { _tag: "Stop" }),
          settled({ _tag: "Unconfirmed", reason: "interrupted", attemptedAt: at(noon) }),
          PostFinished.make({ result: "unconfirmed" }),
        ),
      ),
  );

  it.effect(
    "stopped while the call waited for its social account's turn: nothing left, so it is tried again as a new attempt",
    () =>
      story(
        ...due,
        Story.given(post, callStarted()),
        runAgain,
        Story.then(post, callEnded(notSent, { _tag: "Retry", delayMillis: 1000 })),
        Story.advance("1 second"),
        Story.then(post, callStarted(0, 2)),
        Story.call(Platform.publish, { idempotencyKey: keyOf(0, 2), round: 1, attempt: 2 }),
        Story.succeed(Platform.publish, live()),
        Story.then(
          post,
          callEnded(live(), { _tag: "Stop" }, 0, 2),
          published("2026-11-30T12:00:01Z"),
          PostFinished.make({ result: "published" }),
        ),
      ),
  );

  it.effect(
    "cancelled while its call waited for the turn: nothing left, so it is cancelled, not unconfirmed",
    () =>
      story(
        ...due,
        Story.given(post, callStarted()),
        as(scheduler),
        Story.when(CancelPost.make({ postId })),
        Story.then(post, PostCancelled.make({ freed: { slot: null, month: null } })),
        runAgain,
        Story.then(
          post,
          callEnded(notSent, { _tag: "Stop" }),
          settled({ _tag: "Cancelled" }),
          PostFinished.make({ result: "cancelled" }),
        ),
      ),
  );

  it.effect("stopped after the end was recorded: it reads what followed, and calls nothing", () =>
    story(
      ...due,
      Story.given(
        post,
        callStarted(),
        callEnded(live(), { _tag: "Stop" }),
        published(noon),
        PostFinished.make({ result: "published" }),
      ),
      runAgain,
      Story.then(post),
      Story.saga(SendTarget, round(), { _tag: "Completed", result: undefined }),
    ),
  );

  it.effect(
    "stopped during the wait before another try: it waits on, then tries the next attempt",
    () =>
      story(
        ...due,
        Story.given(
          post,
          callStarted(),
          callEnded(refusedAs("PlatformUnavailable"), { _tag: "Retry", delayMillis: 60_000 }),
        ),
        runAgain,
        Story.then(post),
        Story.advance("1 minute"),
        Story.then(post, callStarted(0, 2)),
        Story.call(Platform.publish, { idempotencyKey: keyOf(0, 2) }),
        Story.succeed(Platform.publish, live()),
        Story.then(
          post,
          callEnded(live(), { _tag: "Stop" }, 0, 2),
          published("2026-11-30T12:01:00Z"),
          PostFinished.make({ result: "published" }),
        ),
      ),
  );

  it.effect(
    "cancelled while its call was in flight: a resume could send it, so it is left unconfirmed",
    () =>
      story(
        ...due,
        Story.given(post, callStarted(), callDispatched()),
        as(scheduler),
        Story.when(CancelPost.make({ postId })),
        Story.then(post, PostCancelled.make({ freed: { slot: null, month: null } })),
        runAgain,
        Story.then(
          post,
          callEnded({ _tag: "Unknown", reason: "interrupted" }, { _tag: "Stop" }),
          settled({ _tag: "Unconfirmed", reason: "interrupted", attemptedAt: at(noon) }),
          PostFinished.make({ result: "unconfirmed" }),
        ),
      ),
  );
});

describe("a call's request leaves once, inside its social account's turn", () => {
  it.effect(
    "a started call is dispatched once: asked again, it records nothing and must not leave",
    () =>
      story(
        ...due,
        Story.given(post, callStarted()),
        Story.when(DispatchCall.make({ postId, targetId: t1, round: 1, part: 0, attempt: 1 })),
        Story.then(post, callDispatched()),
        Story.when(DispatchCall.make({ postId, targetId: t1, round: 1, part: 0, attempt: 1 })),
        Story.then(post),
      ),
  );

  it.effect("a call never started, ended, or on a target asked to cancel is not dispatched", () =>
    story(
      ...due,
      Story.when(DispatchCall.make({ postId, targetId: t1, round: 1, part: 0, attempt: 1 })),
      Story.then(post),
      Story.given(post, callStarted()),
      as(scheduler),
      Story.when(CancelPost.make({ postId })),
      Story.then(post, PostCancelled.make({ freed: { slot: null, month: null } })),
      Story.when(DispatchCall.make({ postId, targetId: t1, round: 1, part: 0, attempt: 1 })),
      Story.then(post),
    ),
  );
});

describe("a thread goes out part by part", () => {
  it.effect(
    "the next part waits its delay after the one before went live, and the target is its first part",
    () =>
      story(
        Story.clock(noon),
        Story.given(post, created(thread), scheduled(noon), started()),
        runAgain,
        Story.then(post, callStarted(0)),
        Story.call(Platform.publish, { part: 0 }),
        Story.succeed(Platform.publish, live("root")),
        Story.then(post, callEnded(live("root"), { _tag: "Next", part: 1, delaySeconds: 60 }, 0)),
        Story.advance("59 seconds"),
        Story.then(post),
        Story.advance("1 second"),
        Story.then(post, callStarted(1)),
        Story.call(Platform.publish, { part: 1, idempotencyKey: keyOf(1) }),
        Story.succeed(Platform.publish, live("reply")),
        Story.then(
          post,
          callEnded(live("reply"), { _tag: "Stop" }, 1),
          published("2026-11-30T12:01:00Z", "root"),
          PostFinished.make({ result: "published" }),
        ),
      ),
  );

  it.effect(
    "the first part that fails ends the round: the parts live stay, and the post is partly published",
    () =>
      story(
        Story.clock(noon),
        Story.given(post, created(thread), scheduled(noon), started()),
        runAgain,
        Story.then(post, callStarted(0)),
        Story.call(Platform.publish, { part: 0 }),
        Story.succeed(Platform.publish, live("root")),
        Story.then(post, callEnded(live("root"), { _tag: "Next", part: 1, delaySeconds: 60 }, 0)),
        Story.advance("1 minute"),
        Story.then(post, callStarted(1)),
        Story.call(Platform.publish, { part: 1 }),
        Story.fail(Platform.publish, BadRequest.make({ code: "replyTargetGone" })),
        Story.then(
          post,
          callEnded(refusedAs("BadRequest", "replyTargetGone"), { _tag: "Stop" }, 1),
          settled({ _tag: "Failed", reason: "partsNotSent", code: "replyTargetGone" }),
          PostFinished.make({ result: "partiallyPublished" }),
        ),
      ),
  );

  it.effect(
    "a cancel between two parts sends nothing more, and the target is cancelled when its wait ends",
    () =>
      story(
        Story.clock(noon),
        Story.given(post, created(thread), scheduled(noon), started()),
        runAgain,
        Story.then(post, callStarted(0)),
        Story.call(Platform.publish, { part: 0 }),
        Story.succeed(Platform.publish, live("root")),
        Story.then(post, callEnded(live("root"), { _tag: "Next", part: 1, delaySeconds: 60 }, 0)),
        as(scheduler),
        Story.when(CancelPost.make({ postId })),
        Story.then(post, PostCancelled.make({ freed: { slot: null, month: null } })),
        Story.advance("1 minute"),
        Story.then(
          post,
          settled({ _tag: "Cancelled" }),
          PostFinished.make({ result: "partiallyPublished" }),
        ),
        Story.saga(SendTarget, round(), { _tag: "Completed", result: undefined }),
      ),
  );
});

describe("work that arrives late finds a state that refuses it", () => {
  it.effect("a deadline for an earlier revision records nothing", () =>
    story(
      Story.clock(noon),
      Story.given(post, created(), scheduled("2026-11-30T13:00:00Z", 2)),
      Story.when(StartPublishing.make({ postId, revision: 1 })),
      Story.then(post),
    ),
  );

  it.effect("a deadline over an hour late misses the post: nothing is sent late", () =>
    story(
      Story.clock("2026-11-30T13:30:00Z"),
      Story.given(post, created(), scheduled(noon)),
      Story.when(StartPublishing.make({ postId, revision: 1 })),
      Story.then(post, PostMissed.make({ revision: 1 })),
    ),
  );

  it.effect("a post deleted while it waited between tries sends nothing more", () =>
    story(
      ...due,
      Story.given(
        post,
        callStarted(),
        callEnded(refusedAs("PlatformUnavailable"), { _tag: "Retry", delayMillis: 60_000 }),
      ),
      as(scheduler),
      Story.when(DeletePost.make({ postId })),
      Story.then(post, PostDeleted.make()),
      runAgain,
      Story.advance("1 minute"),
      Story.then(post),
      Story.saga(SendTarget, round(), { _tag: "Completed", result: undefined }),
    ),
  );

  it.effect("a post is not deleted while a call is in flight", () =>
    story(
      ...due,
      Story.given(post, callStarted()),
      as(scheduler),
      Story.when(DeletePost.make({ postId })),
      Story.rejected(CallInFlight.make()),
      Story.then(post),
    ),
  );

  it.effect("a round retried since stops: only the new round sends", () =>
    story(
      ...due,
      Story.given(
        post,
        callStarted(),
        callEnded({ _tag: "Unknown", reason: "noResponse" }, { _tag: "Stop" }),
        settled({ _tag: "Unconfirmed", reason: "noResponse", attemptedAt: at(noon) }),
        PostFinished.make({ result: "unconfirmed" }),
        TargetRetried.make({ targetId: t1, round: 2 }),
      ),
      runAgain,
      Story.then(post),
      Story.saga(SendTarget, round(), { _tag: "Completed", result: undefined }),
    ),
  );
});

describe("what a person does about a target that did not go out", () => {
  const unconfirmed = [
    ...due,
    Story.given(
      post,
      callStarted(),
      callEnded({ _tag: "Unknown", reason: "noResponse" }, { _tag: "Stop" }),
      settled({ _tag: "Unconfirmed", reason: "noResponse", attemptedAt: at(noon) }),
      PostFinished.make({ result: "unconfirmed" }),
    ),
    as(scheduler),
  ] as const;

  it.effect(
    "found on the platform, it is published as of the call, and the post's result is revised",
    () =>
      story(
        ...unconfirmed,
        Story.advance("1 hour"),
        Story.when(
          ConfirmTarget.make({
            postId,
            targetId: t1,
            found: true,
            platformPostId: "status-5",
            permalink: null,
          }),
        ),
        Story.then(
          post,
          published(noon, "status-5", null),
          PostFinished.make({ result: "published" }),
        ),
        standing("Finished", 1),
      ),
  );

  it.effect("not found, it failed; retried, a new round sends it", () =>
    story(
      ...unconfirmed,
      Story.advance("1 hour"),
      Story.when(
        ConfirmTarget.make({
          postId,
          targetId: t1,
          found: false,
          platformPostId: null,
          permalink: null,
        }),
      ),
      Story.then(
        post,
        settled({ _tag: "Failed", reason: "notPublished", code: null }),
        PostFinished.make({ result: "failed" }),
      ),
      Story.when(RetryTarget.make({ postId, targetId: t1 })),
      Story.then(post, TargetRetried.make({ targetId: t1, round: 2 }), callStarted(0, 1, t1, 2)),
      standing("Publishing", 1),
      Story.call(Platform.publish, { idempotencyKey: keyOf(0, 1, t1, 2) }),
      Story.succeed(Platform.publish, live("status-2")),
      Story.then(
        post,
        callEnded(live("status-2"), { _tag: "Stop" }, 0, 1, t1, 2),
        published("2026-11-30T13:00:00Z", "status-2", "https://social.example/@peal/status-2", 2),
        PostFinished.make({ result: "published" }),
      ),
    ),
  );
});

describe("several social accounts", () => {
  it.effect("each social account settles on its own, and the post adds them up", () =>
    story(
      Story.clock(noon),
      Story.given(post, created(undefined, twoTargets), scheduled(noon), started()),
      Story.start(SendTarget, round(t1), { postId, targetId: t1, round: 1 }),
      Story.start(SendTarget, round(t2), { postId, targetId: t2, round: 1 }),
      Story.then(post, Story.anyOrder(callStarted(0, 1, t1), callStarted(0, 1, t2))),
      Story.call("m", Platform.publish, { socialAccountId: mastodon }),
      Story.call("b", Platform.publish, { socialAccountId: bluesky }),
      Story.succeed("m", Platform.publish, live("m-1")),
      Story.then(post, callEnded(live("m-1"), { _tag: "Stop" }), published(noon, "m-1")),
      Story.fail("b", Platform.publish, BadRequest.make({ code: "contentRejected" })),
      Story.then(
        post,
        callEnded(refusedAs("BadRequest", "contentRejected"), { _tag: "Stop" }, 0, 1, t2),
        settled({ _tag: "Failed", reason: "contentRejected", code: "contentRejected" }, t2),
        PostFinished.make({ result: "partiallyPublished" }),
      ),
    ),
  );
});
