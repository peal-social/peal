import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import { Post } from "../src/publishing/Post.aggregate.ts";
import {
  PostCancelled,
  PostCannotSchedule,
  PostCreated,
  PostPublishingStarted,
  PostReviewed,
  PostScheduled,
  PostUpdated,
  ReviewPost,
  SchedulePost,
  TargetOutcomeRecorded,
  UpdatePost,
} from "../src/publishing/Post.command.ts";
import {
  PublishDispatcher,
  Publishing,
  PublishingHandlers,
} from "../src/publishing/Publishing.model.ts";
import {
  ConfigureQueueSlots,
  Queue,
  QueueSlotsConfigured,
} from "../src/publishing/QueueAndWebhooks.aggregate.ts";
import { humanMember } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";

const workspaceId = WorkspaceId.make("ws_repeats");
const postId = PostId.make("post_1");
const postRef = Post.ref(postId);
const owner = humanMember(workspaceId, UserId.make("usr_owner"), "owner");
const timeZone = TimeZone.make("UTC");

const targets = [
  {
    platform: "linkedin" as const,
    socialAccountId: SocialAccountId.make("sa_1"),
    targetId: PostTargetId.make("tgt_1"),
  },
];

const partsOf = (text: string) => [{ mediaIds: [], text }];

const created = new PostCreated({
  idempotencyKey: "idem_1",
  parts: partsOf("First"),
  postId,
  targets,
  workspaceId,
});

const save = (text: string) =>
  new UpdatePost({ parts: partsOf(text), postId, targets, workspaceId });

const saved = (text: string, revision: number) =>
  new PostUpdated({ parts: partsOf(text), postId, revision, targets, workspaceId });

const scheduleFor = (time: string) => ({
  postId,
  scheduledAt: DateTime.makeUnsafe(time),
  timeZone,
  workspaceId,
});

const approval = {
  comment: null,
  decision: "approved" as const,
  postId,
  reviewerName: "Maya",
  revision: 0,
  workspaceId,
};

const story = Story.make(Publishing, { layer: PublishingHandlers, stub: [PublishDispatcher] });

/** What the server is told when a post is saved. */
const publishCancelled = [
  Story.call(PublishDispatcher.cancelScheduledPublish, { postId, workspaceId }),
  Story.succeed(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
] as const;

/** What the server is told when a post is scheduled. */
const publishQueued = [
  Story.call(PublishDispatcher.enqueueScheduledPublish, { postId, workspaceId }),
  Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
  Story.call(PublishDispatcher.emitWebhook, { eventType: "post.scheduled", postId, workspaceId }),
  Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
] as const;

const outcome = (status: "published" | "unconfirmed") =>
  new TargetOutcomeRecorded({
    failureReason: null,
    liveVerification: "verifiedPublic",
    nextPostStatus: status,
    permalink: null,
    platformPostId: null,
    postId,
    status,
    targetId: PostTargetId.make("tgt_1"),
    workspaceId,
  });

const started = new PostPublishingStarted({ postId, round: 1, workspaceId });

describe("the same command sent twice", () => {
  it.effect("saves a draft once, so the revision its editor knows stays the current one", () =>
    story(
      Story.given(postRef, created),
      Story.provide(CurrentActor, owner),
      Story.when(save("Second")),
      Story.then(postRef, saved("Second", 1)),
      ...publishCancelled,
      Story.when(save("Second")),
      Story.then(postRef),
      Story.replied({ revision: 1 }),
      Story.when(save("Third")),
      Story.then(postRef, saved("Third", 2)),
      ...publishCancelled,
    ),
  );

  it.effect("keeps a title once, and saves a new one", () => {
    const named = (title: string) =>
      new UpdatePost({ parts: partsOf("First"), postId, targets, title, workspaceId });
    const renamed = (title: string, revision: number) =>
      new PostUpdated({ parts: partsOf("First"), postId, revision, targets, title, workspaceId });

    return story(
      Story.given(postRef, created),
      Story.provide(CurrentActor, owner),
      Story.when(named("Menu")),
      Story.then(postRef, renamed("Menu", 1)),
      ...publishCancelled,
      Story.when(named("Menu")),
      Story.then(postRef),
      // Leaving the title out keeps it, so this is the same post too.
      Story.when(save("First")),
      Story.then(postRef),
      Story.when(named("Winter menu")),
      Story.then(postRef, renamed("Winter menu", 2)),
      ...publishCancelled,
    );
  });

  it.effect("still takes back a schedule when the same content is saved", () => {
    const scheduled = { ...scheduleFor("2026-12-30T09:00:00Z"), approvedByHuman: false };

    return story(
      Story.given(postRef, created, new PostScheduled(scheduled)),
      Story.provide(CurrentActor, owner),
      Story.when(save("First")),
      Story.then(postRef, saved("First", 1)),
      ...publishCancelled,
    );
  });

  it.effect("schedules once, and again only for another time", () =>
    story(
      Story.given(postRef, created),
      Story.provide(CurrentActor, owner),
      Story.when(new SchedulePost(scheduleFor("2026-12-30T09:00:00Z"))),
      Story.then(
        postRef,
        new PostScheduled({ ...scheduleFor("2026-12-30T09:00:00Z"), approvedByHuman: false }),
      ),
      ...publishQueued,
      Story.when(new SchedulePost(scheduleFor("2026-12-30T09:00:00Z"))),
      Story.then(postRef),
      Story.when(new SchedulePost(scheduleFor("2026-12-30T10:00:00Z"))),
      Story.then(
        postRef,
        new PostScheduled({ ...scheduleFor("2026-12-30T10:00:00Z"), approvedByHuman: false }),
      ),
      ...publishQueued,
    ),
  );

  it.effect("approves a post once", () =>
    story(
      Story.given(postRef, created),
      Story.provide(CurrentActor, owner),
      Story.when(new ReviewPost(approval)),
      Story.then(postRef, new PostReviewed(approval)),
      Story.when(new ReviewPost(approval)),
      Story.then(postRef),
    ),
  );

  it.effect("configures the queue once", () => {
    const queueRef = Queue.ref(workspaceId);
    const slots = [{ dayOfWeek: 1, time: { hour: 9, minute: 0 } }];

    return story(
      Story.provide(CurrentActor, owner),
      Story.when(new ConfigureQueueSlots({ slots, timeZone, workspaceId })),
      Story.then(queueRef, new QueueSlotsConfigured({ slots, timeZone, workspaceId })),
      Story.when(new ConfigureQueueSlots({ slots, timeZone, workspaceId })),
      Story.then(queueRef),
    );
  });

  for (const [state, events] of [
    ["is cancelled", [new PostCancelled({ postId, workspaceId })]],
    ["is going out", [started]],
    ["went out", [started, outcome("published")]],
    ["may have gone out", [started, outcome("unconfirmed")]],
  ] as const) {
    it.effect(`never schedules a post that ${state}`, () =>
      story(
        Story.given(postRef, created, ...events),
        Story.provide(CurrentActor, owner),
        Story.when(new SchedulePost(scheduleFor("2026-12-30T09:00:00Z"))),
        Story.rejected(new PostCannotSchedule()),
      ),
    );
  }
});
