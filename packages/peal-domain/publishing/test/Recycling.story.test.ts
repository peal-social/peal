import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { PostCancelled } from "../src/Post/CancelPost.command.ts";
import type { Content } from "../src/Post/Content.ts";
import { PostCreated } from "../src/Post/CreatePost.command.ts";
import { TargetDropped } from "../src/Post/DropTarget.command.ts";
import { Members } from "../src/Post/Members.external.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { PostNotFound } from "../src/Post/PostNotFound.rejection.ts";
import { ApprovalRequested, PostScheduled } from "../src/Post/SchedulePost.command.ts";
import { QueueNotFound } from "../src/Queue/QueueNotFound.rejection.ts";
import { QueueId } from "../src/Queue/Slot.id.ts";
import { ChangeRecycling, RecyclingChanged } from "../src/Recycling/ChangeRecycling.command.ts";
import { EndRecycling, RecyclingEnded } from "../src/Recycling/EndRecycling.command.ts";
import type { Ending, Interval } from "../src/Recycling/Interval.ts";
import { MakeOccurrence, OccurrenceDue } from "../src/Recycling/MakeOccurrence.command.ts";
import { PauseRecycling, RecyclingPaused } from "../src/Recycling/PauseRecycling.command.ts";
import { PostNotRecyclable } from "../src/Recycling/PostNotRecyclable.rejection.ts";
import { OccurrenceMade, RecordOccurrence } from "../src/Recycling/RecordOccurrence.command.ts";
import { RecyclingEndsTooSoon } from "../src/Recycling/RecyclingEndsTooSoon.rejection.ts";
import { RecyclingPlatformNotSupported } from "../src/Recycling/RecyclingPlatformNotSupported.rejection.ts";
import { RecyclingRule } from "../src/Recycling/RecyclingRule.aggregate.ts";
import {
  occurrencePostOf,
  occurrenceTargetOf,
  RecyclingRuleId,
} from "../src/Recycling/RecyclingRule.id.ts";
import { RecyclingRuleEnded } from "../src/Recycling/RecyclingRuleEnded.rejection.ts";
import { RecyclingRuleNotFound } from "../src/Recycling/RecyclingRuleNotFound.rejection.ts";
import {
  RecyclingRules,
  RecyclingRuleCounted,
  RecyclingRuleUncounted,
} from "../src/Recycling/RecyclingRules.aggregate.ts";
import { Repeated, SourceFreed, SourceTaken } from "../src/Recycling/Repeated.aggregate.ts";
import { RecyclingResumed, ResumeRecycling } from "../src/Recycling/ResumeRecycling.command.ts";
import {
  RecyclingRuleExists,
  RecyclingStarted,
  StartRecycling,
} from "../src/Recycling/StartRecycling.command.ts";
import { StopRecycling } from "../src/Recycling/StopRecycling.command.ts";
import { TidyRecycling } from "../src/Recycling/TidyRecycling.command.ts";
import { TooManyRecyclingRules } from "../src/Recycling/TooManyRecyclingRules.rejection.ts";
import type { Variant } from "../src/Recycling/Variant.ts";
import { Directory } from "../src/Rules/Directory.external.ts";
import { Month } from "../src/Schedule/Schedule.ts";
import {
  socialAccounts,
  as,
  at,
  author,
  contributor,
  created,
  hello,
  known,
  mastodon,
  otherWs,
  paris,
  post,
  postId,
  scheduleAt,
  scheduled,
  scheduler,
  story,
  t1,
  t2,
  text,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only. The source goes out on Monday 30 November
// 2026 at 10:00 in Paris (09:00 UTC); the clock reads 08:00 UTC.

const ruleId = RecyclingRuleId.make("rule-1");
const rule = RecyclingRule.ref(ruleId);
const repeated = Repeated.ref(postId);
const counted = RecyclingRules.ref(ws);
const weekly: Interval = { count: 1, unit: "weeks" };
const noEnding: Ending = { count: null, until: null };
const december = Month.make("2026-12");
const source = [created(), scheduled("2026-11-30T09:00:00Z")] as const;

const start = (
  over: Partial<{
    ending: Ending;
    variants: ReadonlyArray<Variant>;
    queueId: QueueId | null;
    postId: PostId;
  }> = {},
) =>
  StartRecycling.make({
    ruleId,
    workspaceId: ws,
    postId: over.postId ?? postId,
    interval: weekly,
    ending: over.ending ?? noEnding,
    variants: over.variants ?? [],
    queueId: over.queueId ?? null,
  });

type StartedOver = Partial<{ ending: Ending; variants: ReadonlyArray<Variant> }>;
const startedFields = (over: StartedOver = {}) => ({
  workspaceId: ws,
  sourcePostId: postId,
  anchorAt: at("2026-11-30T09:00:00Z"),
  timeZone: paris,
  interval: weekly,
  ending: over.ending ?? noEnding,
  variants: over.variants ?? [],
  queueId: null,
  starter: { userId: author },
  nextDueAt: at("2026-12-07T09:00:00Z"),
});
const startedEvent = (over: StartedOver = {}) => RecyclingStarted.make(startedFields(over));

const second = occurrencePostOf(ruleId, 2);
const secondTargets = [{ targetId: occurrenceTargetOf(second, 0), socialAccountId: mastodon }];
const due = OccurrenceDue.make({ occurrence: 2, dueAt: at("2026-12-07T09:00:00Z") });

/** The steps of sending occurrence 2 as the starter is now, with its billing and directory answers. */
const sentAs = (permissions: ReadonlyArray<string>) =>
  [
    Story.call(Members.now, { workspaceId: ws, userId: author }),
    Story.succeed(Members.now, { _tag: "Member", permissions }),
    Story.call(Allowance.claim, { claimId: `${second}@2026-12`, month: december }),
    Story.succeed(Allowance.claim, { _tag: "Granted", month: december, fresh: true }),
    Story.call(Directory.lookUp, { workspaceId: ws, socialAccountIds: [mastodon] }),
    Story.succeed(Directory.lookUp, { socialAccounts, files: [] }),
  ] as const;

const occurrencePosted = (content: Content = hello) =>
  [
    Story.then(
      Post.ref(second),
      PostCreated.make({ workspaceId: ws, authorId: author, content, targets: secondTargets }),
      PostScheduled.make({
        scheduledBy: author,
        schedule: scheduleAt("2026-12-07T09:00:00Z"),
        revision: 1,
        slot: null,
        month: december,
        freed: { slot: null, month: null },
      }),
    ),
    Story.then(
      Fingerprints.ref(mastodon),
      FingerprintKept.make({
        postId: second,
        digest: digestOf(content),
        at: at("2026-12-07T09:00:00Z"),
      }),
    ),
  ] as const;

const tidied = [
  Story.then(repeated, SourceFreed.make({ ruleId })),
  Story.then(counted, RecyclingRuleUncounted.make({ ruleId })),
] as const;

describe("starting a rule", () => {
  it.effect("a post that goes out repeats from its time, the next one interval after it", () =>
    story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(post, ...source),
      as(scheduler),
      known(),
      Story.when(start()),
      Story.then(rule, startedEvent()),
      Story.then(repeated, SourceTaken.make({ ruleId })),
      Story.then(counted, RecyclingRuleCounted.make({ ruleId })),
      Story.replied({ nextDueAt: at("2026-12-07T09:00:00Z") }),
    ),
  );

  it.effect("a draft, a post waiting for an approval and a cancelled post do not repeat", () =>
    story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(post, created()),
      as(scheduler),
      known(),
      Story.when(start()),
      Story.rejected(PostNotRecyclable.make({ postId, reason: "draft" })),
      Story.given(
        post,
        ApprovalRequested.make({
          requestId: "post-1/approval/1" as never,
          subjectHash: "subject",
          requestedBy: author,
          asker: "person",
          schedule: scheduleAt("2026-11-30T09:00:00Z"),
          revision: 1,
          slot: null,
          month: Month.make("2026-11"),
          freed: { slot: null, month: null },
        }),
      ),
      Story.when(start()),
      Story.rejected(PostNotRecyclable.make({ postId, reason: "awaitingApproval" })),
      Story.given(post, PostCancelled.make({ freed: { slot: null, month: null } })),
      Story.when(start()),
      Story.rejected(PostNotRecyclable.make({ postId, reason: "cancelled" })),
      Story.then(rule),
    ),
  );

  it.effect("a post another rule repeats, or one a rule made, does not repeat", () =>
    story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(post, ...source),
      Story.given(repeated, SourceTaken.make({ ruleId: RecyclingRuleId.make("rule-0") })),
      Story.given(Post.ref(occurrencePostOf(RecyclingRuleId.make("rule-0"), 2)), ...source),
      as(scheduler),
      known(),
      Story.when(start()),
      Story.rejected(PostNotRecyclable.make({ postId, reason: "repeating" })),
      Story.when(start({ postId: occurrencePostOf(RecyclingRuleId.make("rule-0"), 2) })),
      Story.rejected(
        PostNotRecyclable.make({
          postId: occurrencePostOf(RecyclingRuleId.make("rule-0"), 2),
          reason: "occurrence",
        }),
      ),
    ),
  );

  it.effect("another workspace's post, or a queue the workspace lacks, is not found", () =>
    story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(post, ...source),
      as(scheduler),
      known(),
      Story.provide(CurrentActor, member(otherWs, scheduler)),
      Story.when(StartRecycling.make({ ...start(), workspaceId: otherWs })),
      Story.rejected(PostNotFound.make({ postId })),
      as(scheduler),
      Story.when(start({ queueId: QueueId.make("queue-gone") })),
      Story.rejected(QueueNotFound.make({ queueId: QueueId.make("queue-gone") })),
    ),
  );

  it.effect("an ending that leaves nothing to make is refused, and so is a 101st rule", () =>
    story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(post, ...source),
      as(scheduler),
      known(),
      Story.when(start({ ending: { count: null, until: { year: 2026, month: 12, day: 6 } } })),
      Story.rejected(RecyclingEndsTooSoon.make({ firstDueAt: at("2026-12-07T09:00:00Z") })),
      Story.given(
        counted,
        ...Array.from({ length: 100 }, (_, n) =>
          RecyclingRuleCounted.make({ ruleId: RecyclingRuleId.make(`rule-old-${n}`) }),
        ),
      ),
      Story.when(start()),
      Story.rejected(TooManyRecyclingRules.make({ maximum: 100 })),
    ),
  );

  it.effect("a member who may not ask for posts starts none, and an id is used once", () =>
    story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(post, ...source),
      Story.given(rule, startedEvent()),
      as(["post:read", "post:approve"]),
      known(),
      Story.when(start()),
      Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
      as(scheduler),
      Story.when(start()),
      Story.rejected(RecyclingRuleExists.make({ ruleId })),
    ),
  );

  it.effect("rejects evergreen recycling on excluded platforms (YouTube and TikTok)", () => {
    const youtube = SocialAccountId.make("social-account-youtube");
    const tiktok = SocialAccountId.make("social-account-tiktok");
    return story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(
        post,
        created(hello, [
          { targetId: t1, socialAccountId: youtube },
          { targetId: t2, socialAccountId: tiktok },
        ]),
        scheduled("2026-11-30T09:00:00Z"),
      ),
      as(scheduler),
      known({
        socialAccounts: [
          ...socialAccounts,
          { socialAccountId: youtube, platform: "youtube", login: null },
          { socialAccountId: tiktok, platform: "tiktok", login: null },
        ],
      }),
      Story.when(start()),
      Story.rejected(
        RecyclingPlatformNotSupported.make({ postId, platforms: ["tiktok", "youtube"] }),
      ),
      Story.then(rule),
    );
  });

  it.effect("allows recycling once an excluded target was dropped", () => {
    const youtube = SocialAccountId.make("social-account-youtube");
    return story(
      Story.clock("2026-11-30T08:00:00Z"),
      Story.given(
        post,
        created(hello, [
          { targetId: t1, socialAccountId: mastodon },
          { targetId: t2, socialAccountId: youtube },
        ]),
        scheduled("2026-11-30T09:00:00Z"),
        TargetDropped.make({ targetId: t2 }),
      ),
      as(scheduler),
      known({
        socialAccounts: [
          ...socialAccounts,
          { socialAccountId: youtube, platform: "youtube", login: null },
        ],
      }),
      Story.when(start()),
      Story.then(rule, startedEvent()),
      Story.then(repeated, SourceTaken.make({ ruleId })),
      Story.then(counted, RecyclingRuleCounted.make({ ruleId })),
    );
  });
});

describe("making occurrences", () => {
  it.effect(
    "at its source's time, the rule sends the next post as its starter is now, and counts it",
    () =>
      story(
        Story.clock("2026-11-30T08:00:00Z"),
        Story.given(post, ...source),
        as(scheduler),
        known(),
        Story.when(start()),
        Story.then(rule, startedEvent()),
        Story.then(repeated, SourceTaken.make({ ruleId })),
        Story.then(counted, RecyclingRuleCounted.make({ ruleId })),
        // The deadline, at the source's time: one occurrence ahead.
        Story.advance("1 hour"),
        Story.then(rule, due),
        ...sentAs(scheduler),
        ...occurrencePosted(),
        Story.then(
          rule,
          OccurrenceMade.make({
            occurrence: 2,
            postId: second,
            dueAt: at("2026-12-07T09:00:00Z"),
            at: at("2026-12-07T09:00:00Z"),
            nextDueAt: at("2026-12-14T09:00:00Z"),
          }),
        ),
      ),
  );

  it.effect("the occurrence says the variant whose turn it is", () => {
    const variant = { text: "Said another way", overrides: [] };
    return story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, ...source),
      Story.given(rule, startedEvent({ variants: [variant] })),
      Story.when(MakeOccurrence.make({ ruleId, occurrence: 2 })),
      Story.then(rule, due),
      ...sentAs(scheduler),
      ...occurrencePosted(text("Said another way")),
      Story.then(
        rule,
        OccurrenceMade.make({
          occurrence: 2,
          postId: second,
          dueAt: at("2026-12-07T09:00:00Z"),
          at: at("2026-12-07T09:00:00Z"),
          nextDueAt: at("2026-12-14T09:00:00Z"),
        }),
      ),
    );
  });

  it.effect(
    "the occurrence that reaches the count ends the rule, completed, and lets the source go",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(post, ...source),
        Story.given(rule, startedEvent({ ending: { count: 2, until: null } }), due),
        Story.given(repeated, SourceTaken.make({ ruleId })),
        Story.given(counted, RecyclingRuleCounted.make({ ruleId })),
        Story.when(
          RecordOccurrence.make({
            ruleId,
            occurrence: 2,
            postId: second,
            at: at("2026-12-07T09:00:00Z"),
          }),
        ),
        Story.then(
          rule,
          OccurrenceMade.make({
            occurrence: 2,
            postId: second,
            dueAt: at("2026-12-07T09:00:00Z"),
            at: at("2026-12-07T09:00:00Z"),
            nextDueAt: null,
          }),
          RecyclingEnded.make({ reason: "completed" }),
        ),
        ...tidied,
        // Recorded again, it records nothing.
        Story.when(
          RecordOccurrence.make({
            ruleId,
            occurrence: 2,
            postId: second,
            at: at("2026-12-07T09:00:00Z"),
          }),
        ),
        Story.then(rule),
      ),
  );

  it.effect(
    "a time missed while nothing ran is skipped: the next is due after now, never caught up",
    () =>
      story(
        Story.clock("2026-12-16T12:00:00Z"),
        Story.given(post, ...source),
        Story.given(rule, startedEvent()),
        Story.when(MakeOccurrence.make({ ruleId, occurrence: 2 })),
        Story.then(rule, OccurrenceDue.make({ occurrence: 2, dueAt: at("2026-12-21T09:00:00Z") })),
        // A deadline for another occurrence records nothing.
        Story.when(MakeOccurrence.make({ ruleId, occurrence: 3 })),
        Story.then(rule),
        Story.call(Members.now, {}),
        Story.succeed(Members.now, { _tag: "Gone" }),
        Story.then(rule, RecyclingEnded.make({ reason: "starterGone" })),
      ),
  );

  it.effect("a starter who left the workspace ends the rule, and its source goes free", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, ...source),
      Story.given(rule, startedEvent()),
      Story.given(repeated, SourceTaken.make({ ruleId })),
      Story.given(counted, RecyclingRuleCounted.make({ ruleId })),
      Story.when(MakeOccurrence.make({ ruleId, occurrence: 2 })),
      Story.then(rule, due),
      Story.call(Members.now, { workspaceId: ws, userId: author }),
      Story.succeed(Members.now, { _tag: "Gone" }),
      Story.then(rule, RecyclingEnded.make({ reason: "starterGone" })),
      ...tidied,
    ),
  );

  it.effect(
    "a month with no room in the plan ends the rule, the claim given back, and nothing counted",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(post, ...source),
        Story.given(rule, startedEvent()),
        Story.when(MakeOccurrence.make({ ruleId, occurrence: 2 })),
        Story.then(rule, due),
        Story.call(Members.now, {}),
        Story.succeed(Members.now, { _tag: "Member", permissions: scheduler }),
        Story.call(Allowance.claim, {}),
        Story.succeed(Allowance.claim, { _tag: "Refused", month: december, reason: "monthFull" }),
        Story.call(Directory.lookUp, {}),
        Story.succeed(Directory.lookUp, { socialAccounts, files: [] }),
        Story.then(rule, RecyclingEnded.make({ reason: "planLimit" })),
        Story.then(Post.ref(second)),
      ),
  );

  it.effect("a starter who may no longer ask ends the rule starterGone", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, ...source),
      Story.given(rule, startedEvent()),
      Story.when(MakeOccurrence.make({ ruleId, occurrence: 2 })),
      Story.then(rule, due),
      Story.call(Members.now, {}),
      Story.succeed(Members.now, { _tag: "Member", permissions: ["post:read"] }),
      Story.call(Allowance.claim, {}),
      Story.succeed(Allowance.claim, { _tag: "Granted", month: december, fresh: true }),
      Story.call(Directory.lookUp, {}),
      Story.succeed(Directory.lookUp, { socialAccounts, files: [] }),
      Story.call(Allowance.release, { claimId: `${second}@2026-12` }),
      Story.succeed(Allowance.release, undefined),
      Story.then(rule, RecyclingEnded.make({ reason: "starterGone" })),
    ),
  );

  it.effect("a source cancelled since ends the rule withdrawn, which a member may resume", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, ...source, PostCancelled.make({ freed: { slot: null, month: null } })),
      Story.given(rule, startedEvent()),
      Story.when(MakeOccurrence.make({ ruleId, occurrence: 2 })),
      Story.then(rule, due, RecyclingEnded.make({ reason: "sourceWithdrawn" })),
    ),
  );

  it.effect("a queue removed since ends the rule queueGone", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(post, ...source),
      Story.given(
        rule,
        RecyclingStarted.make({ ...startedFields(), queueId: QueueId.make("queue-gone") }),
      ),
      Story.when(MakeOccurrence.make({ ruleId, occurrence: 2 })),
      Story.then(rule, due, RecyclingEnded.make({ reason: "queueGone" })),
    ),
  );

  it.effect(
    "a source deleted ends the rule sourceGone; an end for another occurrence records nothing",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(rule, startedEvent()),
        Story.when(EndRecycling.make({ ruleId, occurrence: 5, reason: "planLimit" })),
        Story.then(rule),
        Story.when(MakeOccurrence.make({ ruleId, occurrence: 2 })),
        Story.then(rule, due, RecyclingEnded.make({ reason: "sourceGone" })),
      ),
  );
});

describe("members change, pause, resume and stop a rule", () => {
  it.effect("paused, a rule makes nothing; resumed, it goes on from its plan", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(rule, startedEvent()),
      Story.given(repeated, SourceTaken.make({ ruleId })),
      Story.given(counted, RecyclingRuleCounted.make({ ruleId })),
      as(scheduler),
      known(),
      Story.when(PauseRecycling.make({ ruleId })),
      Story.then(rule, RecyclingPaused.make()),
      Story.replied({ status: "Paused" as const, made: 1, nextDueAt: at("2026-12-07T09:00:00Z") }),
      Story.when(MakeOccurrence.make({ ruleId, occurrence: 2 })),
      Story.then(rule),
      Story.when(ResumeRecycling.make({ ruleId, workspaceId: ws, postId, variants: null })),
      Story.then(
        rule,
        RecyclingResumed.make({ nextDueAt: at("2026-12-07T09:00:00Z"), variants: [] }),
      ),
      // Its deadline is armed again, at its latest occurrence's time: the source, never given here, is gone.
      Story.then(rule, due, RecyclingEnded.make({ reason: "sourceGone" })),
      ...tidied,
    ),
  );

  it.effect(
    "a rule ended for a reason a member put right resumes, taking its source and its count again",
    () =>
      story(
        Story.clock("2026-12-08T09:00:00Z"),
        Story.given(rule, startedEvent(), RecyclingEnded.make({ reason: "planLimit" })),
        as(scheduler),
        known(),
        Story.when(ResumeRecycling.make({ ruleId, workspaceId: ws, postId, variants: null })),
        Story.then(
          rule,
          RecyclingResumed.make({ nextDueAt: at("2026-12-14T09:00:00Z"), variants: [] }),
        ),
        Story.then(repeated, SourceTaken.make({ ruleId })),
        Story.then(counted, RecyclingRuleCounted.make({ ruleId })),
        // Armed again at once: the source, never given here, is gone.
        Story.then(
          rule,
          OccurrenceDue.make({ occurrence: 2, dueAt: at("2026-12-14T09:00:00Z") }),
          RecyclingEnded.make({ reason: "sourceGone" }),
        ),
        ...tidied,
      ),
  );

  it.effect("a rule stopped stays stopped: it neither resumes, changes nor pauses", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(rule, startedEvent()),
      Story.given(repeated, SourceTaken.make({ ruleId })),
      Story.given(counted, RecyclingRuleCounted.make({ ruleId })),
      as(scheduler),
      known(),
      Story.when(StopRecycling.make({ ruleId })),
      Story.then(rule, RecyclingEnded.make({ reason: "stopped" })),
      ...tidied,
      Story.when(ResumeRecycling.make({ ruleId, workspaceId: ws, postId, variants: null })),
      Story.rejected(RecyclingRuleEnded.make({ ruleId, reason: "stopped" })),
      Story.when(ChangeRecycling.make({ ruleId, ending: noEnding, variants: [] })),
      Story.rejected(RecyclingRuleEnded.make({ ruleId, reason: "stopped" })),
      Story.when(PauseRecycling.make({ ruleId })),
      Story.rejected(RecyclingRuleEnded.make({ ruleId, reason: "stopped" })),
    ),
  );

  it.effect(
    "a new ending that leaves out the occurrence planned is refused; one that keeps it is taken",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(rule, startedEvent()),
        as(scheduler),
        Story.when(
          ChangeRecycling.make({
            ruleId,
            ending: { count: null, until: { year: 2026, month: 12, day: 1 } },
            variants: [],
          }),
        ),
        Story.rejected(RecyclingEndsTooSoon.make({ firstDueAt: at("2026-12-07T09:00:00Z") })),
        Story.when(
          ChangeRecycling.make({ ruleId, ending: { count: 5, until: null }, variants: [] }),
        ),
        Story.then(
          rule,
          RecyclingChanged.make({ ending: { count: 5, until: null }, variants: [] }),
        ),
      ),
  );

  it.effect("a member who only writes posts changes their own rules, not another's", () =>
    story(
      Story.given(rule, startedEvent()),
      as(contributor, "user-of-ws-1-other"),
      Story.when(PauseRecycling.make({ ruleId })),
      Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
      as(contributor),
      Story.when(PauseRecycling.make({ ruleId })),
      Story.then(rule, RecyclingPaused.make()),
    ),
  );

  it.effect("a rule never started is not found", () =>
    story(
      as(scheduler),
      known(),
      Story.when(StopRecycling.make({ ruleId })),
      Story.rejected(RecyclingRuleNotFound.make({ ruleId })),
      Story.when(ResumeRecycling.make({ ruleId, workspaceId: ws, postId, variants: null })),
      Story.rejected(RecyclingRuleNotFound.make({ ruleId })),
    ),
  );

  it.effect("resuming a paused rule is refused if its source targets an excluded platform", () => {
    const tiktok = SocialAccountId.make("social-account-tiktok");
    return story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(
        post,
        created(hello, [{ targetId: t1, socialAccountId: tiktok }]),
        scheduled("2026-11-30T09:00:00Z"),
      ),
      Story.given(rule, startedEvent(), RecyclingPaused.make()),
      as(scheduler),
      known({
        socialAccounts: [
          ...socialAccounts,
          { socialAccountId: tiktok, platform: "tiktok", login: null },
        ],
      }),
      Story.when(ResumeRecycling.make({ ruleId, workspaceId: ws, postId, variants: null })),
      Story.rejected(RecyclingPlatformNotSupported.make({ postId, platforms: ["tiktok"] })),
    );
  });
});

describe("tidying after a rule ends", () => {
  // `RecyclingTidying` reads the rule ended, then frees its source and its count; a member may
  // resume the rule between the two. The freeing is decided with the rule, so it frees nothing then.
  it.effect("a rule resumed before its tidying keeps its source and its count", () =>
    story(
      Story.clock("2026-12-08T09:00:00Z"),
      Story.given(
        rule,
        startedEvent(),
        RecyclingEnded.make({ reason: "planLimit" }),
        RecyclingResumed.make({ nextDueAt: at("2026-12-14T09:00:00Z"), variants: [] }),
      ),
      Story.given(repeated, SourceTaken.make({ ruleId })),
      Story.given(counted, RecyclingRuleCounted.make({ ruleId })),
      Story.when(TidyRecycling.make({ ruleId, workspaceId: ws, postId })),
      Story.then(repeated),
      Story.then(counted),
    ),
  );

  it.effect("a rule still ended lets its source and its count go, once", () =>
    story(
      Story.given(rule, startedEvent(), RecyclingEnded.make({ reason: "stopped" })),
      Story.given(repeated, SourceTaken.make({ ruleId })),
      Story.given(counted, RecyclingRuleCounted.make({ ruleId })),
      Story.when(TidyRecycling.make({ ruleId, workspaceId: ws, postId })),
      ...tidied,
      Story.when(TidyRecycling.make({ ruleId, workspaceId: ws, postId })),
      Story.then(repeated),
      Story.then(counted),
    ),
  );
});
