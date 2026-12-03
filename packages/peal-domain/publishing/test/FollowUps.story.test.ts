import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { ApprovalsChosen } from "../src/Approval/ChooseApprovals.command.ts";
import { Settings } from "../src/Approval/Settings.aggregate.ts";
import {
  ApproveFollowUpRule,
  FollowUpRuleApproved,
} from "../src/FollowUps/ApproveFollowUpRule.command.ts";
import { ArmFollowUp, FollowUpArmed } from "../src/FollowUps/ArmFollowUp.command.ts";
import { FollowUpCancelled } from "../src/FollowUps/CancelFollowUp.command.ts";
import {
  ChangeFollowUpRule,
  FollowUpRuleChanged,
} from "../src/FollowUps/ChangeFollowUpRule.command.ts";
import {
  CheckFollowUp,
  FollowUpDue,
  FollowUpExpired,
} from "../src/FollowUps/CheckFollowUp.command.ts";
import { FollowUpCallEnded } from "../src/FollowUps/EndFollowUpCall.command.ts";
import { Followed, ScopeFreed } from "../src/FollowUps/Followed.aggregate.ts";
import { FollowUp } from "../src/FollowUps/FollowUp.aggregate.ts";
import {
  socialAccountDayIdOf,
  attemptIdOf,
  FollowUpId,
  followUpIdOf,
} from "../src/FollowUps/FollowUp.id.ts";
import { FollowUpRule } from "../src/FollowUps/FollowUpRule.aggregate.ts";
import { FollowUpRuleId, scopeKeyOf } from "../src/FollowUps/FollowUpRule.id.ts";
import { FollowUpRuleNotFound } from "../src/FollowUps/FollowUpRuleNotFound.rejection.ts";
import { Likes } from "../src/FollowUps/Likes.external.ts";
import {
  FollowUpRulePaused,
  PauseFollowUpRule,
} from "../src/FollowUps/PauseFollowUpRule.command.ts";
import { FollowUpPutOff } from "../src/FollowUps/PutOffFollowUp.command.ts";
import { Responder } from "../src/FollowUps/Responder.external.ts";
import {
  FollowUpRuleResumed,
  ResumeFollowUpRule,
} from "../src/FollowUps/ResumeFollowUpRule.command.ts";
import { RuleAlreadyEnded } from "../src/FollowUps/RuleAlreadyEnded.rejection.ts";
import { RuleCount, RuleUncounted } from "../src/FollowUps/RuleCount.aggregate.ts";
import type { RuleApproval } from "../src/FollowUps/RuleState.ts";
import { SendFollowUp } from "../src/FollowUps/SendFollowUp.saga.ts";
import { SocialAccountDay } from "../src/FollowUps/SocialAccountDay.aggregate.ts";
import {
  FollowUpCallStarted,
  FollowUpCounted,
  FollowUpDayTurned,
} from "../src/FollowUps/StartFollowUpCall.command.ts";
import {
  AlreadyFollowedUp,
  FollowUpRuleStarted,
  NothingToFollowUp,
  RuleCounted,
  ScopeTaken,
  StartFollowUpRule,
  TooManyRules,
} from "../src/FollowUps/StartFollowUpRule.command.ts";
import { FollowUpRuleEnded, StopFollowUpRule } from "../src/FollowUps/StopFollowUpRule.command.ts";
import type { Trigger } from "../src/FollowUps/Terms.ts";
import { Members } from "../src/Post/Members.external.ts";
import { TargetSettled } from "../src/Post/TargetSettled.event.ts";
import { Directory } from "../src/Rules/Directory.external.ts";
import { PlatformUnavailable } from "../src/Send/PlatformUnavailable.rejection.ts";
import {
  as,
  at,
  author,
  contributor,
  created,
  mastodon,
  post,
  postId,
  scheduled,
  scheduler,
  started,
  story,
  t1,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only. The post went live on Mastodon at 10:00 on
// 1 December 2026; its window ends seven days later.

const ruleId = FollowUpRuleId.make("rule-1");
const rule = FollowUpRule.ref(ruleId);
const followedPost = Followed.ref(scopeKeyOf(ws, { _tag: "Post", postId }));
const count = RuleCount.ref(ws);
const settings = Settings.ref(ws);
const followUpId = followUpIdOf(t1, "comment");
const followUp = FollowUp.ref(followUpId);
const day = SocialAccountDay.ref(socialAccountDayIdOf(mastodon, "2026-12-01"));
const liveAt = "2026-12-01T10:00:00Z";
const until = "2026-12-08T10:00:00Z";
const comment = "Thanks for reading";
const afterAnHour: Trigger = { _tag: "Delay", minutes: 60 };
const tenLikes: Trigger = { _tag: "Likes", likes: 10 };
const approver = ["post:read", "post:create", "post:update", "post:schedule", "post:approve"];
const mastodonSocialAccount = {
  socialAccounts: [{ socialAccountId: mastodon, platform: "mastodon" as const, login: null }],
  files: [],
};

const start = (over: Partial<{ comment: string | null; repost: boolean; trigger: Trigger }> = {}) =>
  StartFollowUpRule.make({
    ruleId,
    workspaceId: ws,
    scope: { _tag: "Post", postId },
    comment: over.comment === undefined ? comment : over.comment,
    repost: over.repost ?? false,
    trigger: over.trigger ?? afterAnHour,
  });

const ruleStarted = (
  trigger: Trigger = afterAnHour,
  approval: RuleApproval = { _tag: "NotNeeded" },
) =>
  FollowUpRuleStarted.make({
    workspaceId: ws,
    scope: { _tag: "Post", postId },
    comment,
    repost: false,
    trigger,
    starter: { userId: author },
    approval,
  });

const armed = (dueAt: string) =>
  FollowUpArmed.make({
    workspaceId: ws,
    ruleId,
    postId,
    targetId: t1,
    socialAccountId: mastodon,
    platformPostId: "status-1",
    kind: "comment",
    liveAt: at(liveAt),
    until: at(until),
    dueAt: at(dueAt),
  });

const published = TargetSettled.make({
  targetId: t1,
  round: 1,
  settlement: {
    _tag: "Published",
    platformPostId: "status-1",
    permalink: null,
    keptPrivate: false,
    thumbnailNotSet: false,
    publishedAt: at(liveAt),
  },
});

const live = {
  _tag: "Live" as const,
  platformPostId: "reply-1",
  permalink: null,
  keptPrivate: false,
  thumbnailNotSet: false,
};
const starterNow = (permissions: ReadonlyArray<string> = scheduler) => [
  Story.call(Members.now, { workspaceId: ws, userId: author }),
  Story.succeed(Members.now, { _tag: "Member", permissions }),
];
const check = (attempt = 0) => CheckFollowUp.make({ followUpId, attempt });
const runAgain = Story.start(SendFollowUp, attemptIdOf(followUpId, 1), { followUpId, attempt: 1 });

describe("starting a rule", () => {
  it.effect("a rule takes its post, counts, and acts without an approval where none is asked", () =>
    story(
      Story.given(post, created()),
      as(scheduler),
      Story.when(start()),
      Story.then(rule, ruleStarted()),
      Story.then(followedPost, ScopeTaken.make({ ruleId })),
      Story.then(count, RuleCounted.make({ ruleId })),
      Story.replied({
        status: { _tag: "Active" as const },
        approval: { _tag: "NotNeeded" as const },
      }),
    ),
  );

  it.effect("where the workspace holds a member's posts, their rule waits for an approval", () =>
    story(
      Story.given(settings, ApprovalsChosen.make({ approvals: "contributorsAndApplications" })),
      as(contributor),
      Story.when(start()),
      Story.then(rule, ruleStarted(afterAnHour, { _tag: "Pending" })),
      Story.then(followedPost, ScopeTaken.make({ ruleId })),
      Story.then(count, RuleCounted.make({ ruleId })),
    ),
  );

  it.effect("a member who may only write posts starts none where posts need no approval", () =>
    story(
      as(contributor),
      Story.when(start()),
      Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
    ),
  );

  it.effect("staff acting as a member start none", () =>
    story(
      as(scheduler, "user-of-ws-1", {
        _tag: "Session",
        impersonatedBy: UserId.make("staff-1"),
        secondFactor: true,
      }),
      Story.when(start()),
      Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
    ),
  );

  it.effect("a post another rule follows is refused: one rule a post", () =>
    story(
      Story.given(followedPost, ScopeTaken.make({ ruleId: FollowUpRuleId.make("rule-0") })),
      as(scheduler),
      Story.when(start()),
      Story.rejected(AlreadyFollowedUp.make({ ruleId: FollowUpRuleId.make("rule-0") })),
    ),
  );

  it.effect("a workspace keeps 100 rules", () =>
    story(
      Story.given(
        count,
        ...Array.from({ length: 100 }, (_, n) =>
          RuleCounted.make({ ruleId: FollowUpRuleId.make(`rule-old-${n}`) }),
        ),
      ),
      as(scheduler),
      Story.when(start()),
      Story.rejected(TooManyRules.make({ maximum: 100 })),
    ),
  );

  it.effect("a rule asks for a comment, a repost or both", () =>
    story(
      as(scheduler),
      Story.when(start({ comment: null })),
      Story.rejected(NothingToFollowUp.make()),
    ),
  );

  it.effect(
    "started on a post already live, the rule arms its follow-up where the platform carries it",
    () =>
      story(
        Story.clock("2026-12-01T10:30:00Z"),
        Story.given(post, created(), scheduled(liveAt), started(), published),
        as(scheduler),
        Story.when(start()),
        Story.then(rule, ruleStarted()),
        Story.then(followedPost, ScopeTaken.make({ ruleId })),
        Story.then(count, RuleCounted.make({ ruleId })),
        Story.call(Directory.lookUp, { workspaceId: ws, socialAccountIds: [mastodon] }),
        Story.succeed(Directory.lookUp, mastodonSocialAccount),
        Story.then(followUp, armed("2026-12-01T11:00:00Z")),
      ),
  );
});

describe("changing a rule", () => {
  it.effect(
    "a new comment from a member who approves posts in person is approved; from another it waits",
    () =>
      story(
        Story.clock("2026-12-01T09:00:00Z"),
        Story.given(rule, ruleStarted()),
        as(approver),
        Story.when(
          ChangeFollowUpRule.make({
            ruleId,
            workspaceId: ws,
            comment: "Thank you",
            repost: false,
            trigger: afterAnHour,
          }),
        ),
        Story.then(
          rule,
          FollowUpRuleChanged.make({
            comment: "Thank you",
            repost: false,
            trigger: afterAnHour,
            approval: { _tag: "Approved", by: author, at: at("2026-12-01T09:00:00Z") },
          }),
        ),
        as(scheduler),
        Story.when(
          ChangeFollowUpRule.make({
            ruleId,
            workspaceId: ws,
            comment: "Thanks",
            repost: true,
            trigger: afterAnHour,
          }),
        ),
        Story.then(
          rule,
          FollowUpRuleChanged.make({
            comment: "Thanks",
            repost: true,
            trigger: afterAnHour,
            approval: { _tag: "Pending" },
          }),
        ),
      ),
  );

  it.effect("a new trigger keeps the approval as it was", () =>
    story(
      Story.given(rule, ruleStarted(afterAnHour, { _tag: "Pending" })),
      as(approver),
      Story.when(
        ChangeFollowUpRule.make({
          ruleId,
          workspaceId: ws,
          comment,
          repost: false,
          trigger: tenLikes,
        }),
      ),
      Story.then(
        rule,
        FollowUpRuleChanged.make({
          comment,
          repost: false,
          trigger: tenLikes,
          approval: { _tag: "Pending" },
        }),
      ),
    ),
  );

  it.effect(
    "paused and set going again; only its starter or a member who schedules changes it",
    () =>
      story(
        Story.given(rule, ruleStarted()),
        as(scheduler),
        Story.when(PauseFollowUpRule.make({ ruleId })),
        Story.then(rule, FollowUpRulePaused.make()),
        Story.when(PauseFollowUpRule.make({ ruleId })),
        Story.then(rule),
        Story.when(ResumeFollowUpRule.make({ ruleId })),
        Story.then(rule, FollowUpRuleResumed.make()),
        as(contributor, "user-other"),
        Story.when(PauseFollowUpRule.make({ ruleId })),
        Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
      ),
  );

  it.effect("a member who approves posts approves a rule; an application never does", () =>
    story(
      Story.given(rule, ruleStarted(afterAnHour, { _tag: "Pending" })),
      as(approver, "user-of-ws-1", { _tag: "ApiKey", keyId: "key-synthetic" }),
      Story.when(ApproveFollowUpRule.make({ ruleId })),
      Story.rejected(MissingPermission.make({ permission: "post:approve" })),
      as(approver, "user-approver"),
      Story.when(ApproveFollowUpRule.make({ ruleId })),
      Story.then(rule, FollowUpRuleApproved.make({ by: UserId.make("user-approver") })),
    ),
  );

  it.effect("stopped, a rule frees its post, no longer counts, and changes no more", () =>
    story(
      Story.given(rule, ruleStarted()),
      Story.given(followedPost, ScopeTaken.make({ ruleId })),
      Story.given(count, RuleCounted.make({ ruleId })),
      as(scheduler),
      Story.when(StopFollowUpRule.make({ ruleId })),
      Story.then(rule, FollowUpRuleEnded.make({ reason: "stopped" })),
      Story.then(followedPost, ScopeFreed.make({ ruleId })),
      Story.then(count, RuleUncounted.make({ ruleId })),
      Story.when(ResumeFollowUpRule.make({ ruleId })),
      Story.rejected(RuleAlreadyEnded.make({ ruleId, reason: "stopped" })),
    ),
  );

  it.effect("a rule never started is not found", () =>
    story(
      as(scheduler),
      Story.when(PauseFollowUpRule.make({ ruleId })),
      Story.rejected(FollowUpRuleNotFound.make({ ruleId })),
    ),
  );
});

describe("arming", () => {
  const earlier = FollowUpRuleId.make("rule-0");
  const armedByEarlier = FollowUpArmed.make({
    workspaceId: ws,
    ruleId: earlier,
    postId,
    targetId: t1,
    socialAccountId: mastodon,
    platformPostId: "status-1",
    kind: "comment",
    liveAt: at(liveAt),
    until: at(until),
    dueAt: at("2026-12-01T10:40:00Z"),
  });

  it.effect(
    "a rule started again on the post takes over the follow-up its stopped rule left armed",
    () =>
      story(
        Story.clock("2026-12-01T10:30:00Z"),
        Story.given(post, created(), scheduled(liveAt), started(), published),
        Story.given(
          FollowUpRule.ref(earlier),
          ruleStarted(),
          FollowUpRuleEnded.make({ reason: "stopped" }),
        ),
        Story.given(followUp, armedByEarlier),
        as(scheduler),
        Story.when(start()),
        Story.then(rule, ruleStarted()),
        Story.then(followedPost, ScopeTaken.make({ ruleId })),
        Story.then(count, RuleCounted.make({ ruleId })),
        Story.call(Directory.lookUp, { workspaceId: ws, socialAccountIds: [mastodon] }),
        Story.succeed(Directory.lookUp, mastodonSocialAccount),
        Story.then(followUp, armed("2026-12-01T11:00:00Z")),
        // It falls due as the new rule's, and goes out.
        Story.clock("2026-12-01T11:00:00Z"),
        Story.then(followUp, FollowUpDue.make({ attempt: 1, day: "2026-12-01" })),
        ...starterNow(),
        Story.then(
          followUp,
          FollowUpCallStarted.make({ attempt: 1, idempotencyKey: "target-1/comment/1" }),
        ),
        Story.call(Responder.send, { ruleId, idempotencyKey: "target-1/comment/1" }),
        Story.succeed(Responder.send, live),
        Story.then(day, FollowUpCounted.make({ followUpId })),
        Story.then(
          followUp,
          FollowUpCallEnded.make({
            attempt: 1,
            outcome: live,
            after: { _tag: "Sent", platformPostId: "reply-1", permalink: null },
          }),
        ),
      ),
  );

  it.effect(
    "a rule started again after the stopped rule's follow-up was given up acts under a run of its own",
    () =>
      story(
        Story.clock("2026-12-01T10:30:00Z"),
        Story.given(post, created(), scheduled(liveAt), started(), published),
        Story.given(
          FollowUpRule.ref(earlier),
          ruleStarted(),
          FollowUpRuleEnded.make({ reason: "stopped" }),
        ),
        Story.given(followUp, armedByEarlier),
        // The stopped rule's follow-up falls due first, and its run gives it up.
        Story.clock("2026-12-01T10:40:00Z"),
        Story.when(check()),
        Story.then(
          followUp,
          FollowUpDue.make({ attempt: 1, day: "2026-12-01" }),
          FollowUpCancelled.make({ reason: "ruleEnded" }),
        ),
        as(scheduler),
        Story.when(start()),
        Story.then(rule, ruleStarted()),
        Story.then(followedPost, ScopeTaken.make({ ruleId })),
        Story.then(count, RuleCounted.make({ ruleId })),
        Story.call(Directory.lookUp, { workspaceId: ws, socialAccountIds: [mastodon] }),
        Story.succeed(Directory.lookUp, mastodonSocialAccount),
        Story.then(followUp, armed("2026-12-01T11:00:00Z")),
        // Armed again, it counts on from its first run: its next run is a new one, never the first's again.
        Story.clock("2026-12-01T11:00:00Z"),
        Story.then(followUp, FollowUpDue.make({ attempt: 2, day: "2026-12-01" })),
        ...starterNow(),
        Story.then(
          followUp,
          FollowUpCallStarted.make({ attempt: 2, idempotencyKey: "target-1/comment/2" }),
        ),
        Story.call(Responder.send, { ruleId, idempotencyKey: "target-1/comment/2" }),
        Story.succeed(Responder.send, live),
        Story.then(day, FollowUpCounted.make({ followUpId })),
        Story.then(
          followUp,
          FollowUpCallEnded.make({
            attempt: 2,
            outcome: live,
            after: { _tag: "Sent", platformPostId: "reply-1", permalink: null },
          }),
        ),
      ),
  );

  it.effect("a follow-up armed by a rule that still acts stays that rule's", () =>
    story(
      Story.clock("2026-12-01T10:30:00Z"),
      Story.given(post, created(), scheduled(liveAt), started(), published),
      Story.given(FollowUpRule.ref(earlier), ruleStarted()),
      Story.given(followUp, armedByEarlier),
      as(scheduler),
      Story.when(start()),
      Story.then(rule, ruleStarted()),
      Story.then(followedPost, ScopeTaken.make({ ruleId })),
      Story.then(count, RuleCounted.make({ ruleId })),
      Story.call(Directory.lookUp, { workspaceId: ws, socialAccountIds: [mastodon] }),
      Story.succeed(Directory.lookUp, mastodonSocialAccount),
      Story.then(followUp),
    ),
  );

  it.effect(
    "a target already armed for its kind is armed no more: never followed up twice the same way",
    () =>
      story(
        Story.given(followUp, armed("2026-12-01T11:00:00Z")),
        Story.when(
          ArmFollowUp.make({
            followUpId,
            workspaceId: ws,
            ruleId: FollowUpRuleId.make("rule-2"),
            postId,
            targetId: t1,
            socialAccountId: mastodon,
            platformPostId: "status-1",
            kind: "comment",
            liveAt: at(liveAt),
            until: at(until),
            dueAt: at("2026-12-01T11:00:00Z"),
          }),
        ),
        Story.then(followUp),
      ),
  );
});

describe("falling due and going out once", () => {
  it.effect(
    "due, the rule still acts as its starter is now: the call is recorded and counted, then made",
    () =>
      story(
        Story.clock("2026-12-01T11:00:00Z"),
        Story.given(rule, ruleStarted()),
        Story.given(followUp, armed("2026-12-01T11:00:00Z")),
        Story.when(check()),
        Story.then(followUp, FollowUpDue.make({ attempt: 1, day: "2026-12-01" })),
        ...starterNow(),
        Story.then(
          followUp,
          FollowUpCallStarted.make({ attempt: 1, idempotencyKey: "target-1/comment/1" }),
        ),
        Story.call(Responder.send, {
          followUpId,
          ruleId,
          platformPostId: "status-1",
          idempotencyKey: "target-1/comment/1",
        }),
        Story.succeed(Responder.send, live),
        Story.then(day, FollowUpCounted.make({ followUpId })),
        Story.then(
          followUp,
          FollowUpCallEnded.make({
            attempt: 1,
            outcome: live,
            after: { _tag: "Sent", platformPostId: "reply-1", permalink: null },
          }),
        ),
        Story.saga(SendFollowUp, attemptIdOf(followUpId, 1), {
          _tag: "Completed",
          result: undefined,
        }),
      ),
  );

  it.effect("a deadline of an earlier attempt, or one that fires early, does nothing", () =>
    story(
      Story.clock("2026-12-01T10:59:00Z"),
      Story.given(followUp, armed("2026-12-01T11:00:00Z")),
      Story.when(check()),
      Story.then(followUp),
      Story.clock("2026-12-01T11:00:00Z"),
      Story.when(check(3)),
      Story.then(followUp),
    ),
  );

  it.effect(
    "below its threshold, it is read again ten minutes on, as analytics counted, never the platform",
    () =>
      story(
        Story.clock("2026-12-01T10:10:00Z"),
        Story.given(rule, ruleStarted(tenLikes)),
        Story.given(followUp, armed("2026-12-01T10:10:00Z")),
        Story.when(check()),
        Story.then(followUp, FollowUpDue.make({ attempt: 1, day: "2026-12-01" })),
        ...starterNow(),
        Story.call(Likes.count, { socialAccountId: mastodon, platformPostId: "status-1" }),
        Story.succeed(Likes.count, { _tag: "Counted", likes: 3 }),
        Story.then(
          followUp,
          FollowUpPutOff.make({
            attempt: 1,
            dueAt: at("2026-12-01T10:20:00Z"),
            hold: "belowThreshold",
          }),
        ),
        Story.advance("10 minutes"),
        Story.then(followUp, FollowUpDue.make({ attempt: 2, day: "2026-12-01" })),
        ...starterNow(),
        Story.call(Likes.count, {}),
        Story.succeed(Likes.count, { _tag: "Counted", likes: 10 }),
        Story.then(
          followUp,
          FollowUpCallStarted.make({ attempt: 2, idempotencyKey: "target-1/comment/2" }),
        ),
        Story.call(Responder.send, { idempotencyKey: "target-1/comment/2" }),
        Story.succeed(Responder.send, live),
        Story.then(day, FollowUpCounted.make({ followUpId })),
        Story.then(
          followUp,
          FollowUpCallEnded.make({
            attempt: 2,
            outcome: live,
            after: { _tag: "Sent", platformPostId: "reply-1", permalink: null },
          }),
        ),
      ),
  );

  it.effect("past its window, a follow-up expires with what held it", () =>
    story(
      Story.clock("2026-12-08T10:01:00Z"),
      Story.given(followUp, armed("2026-12-08T10:01:00Z")),
      Story.when(check()),
      Story.then(followUp, FollowUpExpired.make({ reason: "belowThreshold" })),
    ),
  );

  it.effect("a social account that carried out ten today waits for tomorrow", () =>
    story(
      Story.clock("2026-12-01T11:00:00Z"),
      Story.given(rule, ruleStarted()),
      Story.given(
        day,
        ...Array.from({ length: 10 }, (_, n) =>
          FollowUpCounted.make({ followUpId: FollowUpId.make(`target-old-${n}/comment`) }),
        ),
      ),
      Story.given(followUp, armed("2026-12-01T11:00:00Z")),
      Story.when(check()),
      Story.then(followUp, FollowUpDue.make({ attempt: 1, day: "2026-12-01" })),
      ...starterNow(),
      Story.then(
        followUp,
        FollowUpPutOff.make({ attempt: 1, dueAt: at("2026-12-02T00:00:00Z"), hold: "dailyLimit" }),
      ),
      Story.then(day),
    ),
  );

  it.effect("a rule not approved where the workspace now holds its starter's posts waits", () =>
    story(
      Story.clock("2026-12-01T11:00:00Z"),
      Story.given(settings, ApprovalsChosen.make({ approvals: "always" })),
      Story.given(rule, ruleStarted()),
      Story.given(followUp, armed("2026-12-01T11:00:00Z")),
      Story.when(check()),
      Story.then(followUp, FollowUpDue.make({ attempt: 1, day: "2026-12-01" })),
      ...starterNow(),
      Story.then(
        followUp,
        FollowUpPutOff.make({ attempt: 1, dueAt: at("2026-12-01T11:10:00Z"), hold: "notApproved" }),
      ),
    ),
  );

  it.effect("a paused rule holds it back", () =>
    story(
      Story.clock("2026-12-01T11:00:00Z"),
      Story.given(rule, ruleStarted(), FollowUpRulePaused.make()),
      Story.given(followUp, armed("2026-12-01T11:00:00Z")),
      Story.when(check()),
      Story.then(
        followUp,
        FollowUpDue.make({ attempt: 1, day: "2026-12-01" }),
        FollowUpPutOff.make({ attempt: 1, dueAt: at("2026-12-01T11:10:00Z"), hold: "paused" }),
      ),
    ),
  );

  it.effect("a starter who left ends the rule, and the follow-up is given up", () =>
    story(
      Story.clock("2026-12-01T11:00:00Z"),
      Story.given(rule, ruleStarted()),
      Story.given(followedPost, ScopeTaken.make({ ruleId })),
      Story.given(count, RuleCounted.make({ ruleId })),
      Story.given(followUp, armed("2026-12-01T11:00:00Z")),
      Story.when(check()),
      Story.then(followUp, FollowUpDue.make({ attempt: 1, day: "2026-12-01" })),
      Story.call(Members.now, { userId: author }),
      Story.succeed(Members.now, { _tag: "Gone" }),
      Story.then(rule, FollowUpRuleEnded.make({ reason: "starterGone" })),
      Story.then(followUp, FollowUpCancelled.make({ reason: "ruleEnded" })),
      Story.then(followedPost, ScopeFreed.make({ ruleId })),
      Story.then(count, RuleUncounted.make({ ruleId })),
    ),
  );

  it.effect("an ended rule's follow-up is given up when it falls due", () =>
    story(
      Story.clock("2026-12-01T11:00:00Z"),
      Story.given(rule, ruleStarted(), FollowUpRuleEnded.make({ reason: "stopped" })),
      Story.given(followUp, armed("2026-12-01T11:00:00Z")),
      Story.when(check()),
      Story.then(
        followUp,
        FollowUpDue.make({ attempt: 1, day: "2026-12-01" }),
        FollowUpCancelled.make({ reason: "ruleEnded" }),
      ),
    ),
  );

  it.effect("a platform that is down puts it off, and it goes on the next try", () =>
    story(
      Story.clock("2026-12-01T11:00:00Z"),
      Story.given(rule, ruleStarted()),
      Story.given(followUp, armed("2026-12-01T11:00:00Z")),
      Story.when(check()),
      Story.then(followUp, FollowUpDue.make({ attempt: 1, day: "2026-12-01" })),
      ...starterNow(),
      Story.then(
        followUp,
        FollowUpCallStarted.make({ attempt: 1, idempotencyKey: "target-1/comment/1" }),
      ),
      Story.call(Responder.send, {}),
      Story.fail(Responder.send, PlatformUnavailable.make({ code: null })),
      Story.then(day, FollowUpCounted.make({ followUpId })),
      Story.then(
        followUp,
        FollowUpCallEnded.make({
          attempt: 1,
          outcome: {
            _tag: "Refused",
            refusal: "PlatformUnavailable",
            code: null,
            retryAfterMillis: null,
          },
          after: { _tag: "PutOff", dueAt: at("2026-12-01T11:10:00Z") },
        }),
      ),
      Story.advance("10 minutes"),
      Story.then(followUp, FollowUpDue.make({ attempt: 2, day: "2026-12-01" })),
      ...starterNow(),
      Story.then(
        followUp,
        FollowUpCallStarted.make({ attempt: 2, idempotencyKey: "target-1/comment/2" }),
      ),
      Story.call(Responder.send, { idempotencyKey: "target-1/comment/2" }),
      Story.succeed(Responder.send, live),
      Story.then(day, FollowUpCounted.make({ followUpId })),
      Story.then(
        followUp,
        FollowUpCallEnded.make({
          attempt: 2,
          outcome: live,
          after: { _tag: "Sent", platformPostId: "reply-1", permalink: null },
        }),
      ),
    ),
  );
});

describe("a run that stops at any point never sends twice", () => {
  const dueNow = [
    Story.clock("2026-12-01T11:00:00Z"),
    Story.given(rule, ruleStarted()),
    Story.given(
      followUp,
      armed("2026-12-01T11:00:00Z"),
      FollowUpDue.make({ attempt: 1, day: "2026-12-01" }),
    ),
  ] as const;

  it.effect("stopped after the call was recorded, the run resumes it, never sends it again", () =>
    story(
      ...dueNow,
      Story.given(
        followUp,
        FollowUpCallStarted.make({ attempt: 1, idempotencyKey: "target-1/comment/1" }),
      ),
      runAgain,
      Story.call(Responder.resume, { idempotencyKey: "target-1/comment/1" }),
      Story.succeed(Responder.resume, live),
      Story.then(
        followUp,
        FollowUpCallEnded.make({
          attempt: 1,
          outcome: live,
          after: { _tag: "Sent", platformPostId: "reply-1", permalink: null },
        }),
      ),
    ),
  );

  it.effect(
    "an answer that cannot be known leaves it unconfirmed, and nothing sends it again",
    () =>
      story(
        ...dueNow,
        Story.given(
          followUp,
          FollowUpCallStarted.make({ attempt: 1, idempotencyKey: "target-1/comment/1" }),
        ),
        runAgain,
        Story.call(Responder.resume, {}),
        Story.succeed(Responder.resume, { _tag: "Unknown", reason: "interrupted" }),
        Story.then(
          followUp,
          FollowUpCallEnded.make({
            attempt: 1,
            outcome: { _tag: "Unknown", reason: "interrupted" },
            after: { _tag: "Unconfirmed", reason: "interrupted" },
          }),
        ),
        runAgain,
        Story.then(followUp),
        Story.when(check(1)),
        Story.then(followUp),
      ),
  );

  it.effect("stopped after the call ended, the run makes no call and records nothing", () =>
    story(
      ...dueNow,
      Story.given(
        followUp,
        FollowUpCallStarted.make({ attempt: 1, idempotencyKey: "target-1/comment/1" }),
        FollowUpCallEnded.make({
          attempt: 1,
          outcome: live,
          after: { _tag: "Sent", platformPostId: "reply-1", permalink: null },
        }),
      ),
      runAgain,
      Story.then(followUp),
    ),
  );

  it.effect(
    "a run that reaches its call after UTC midnight counts it on the new day, not the day it fell due",
    () =>
      story(
        ...dueNow,
        // The day it fell due is full; the day the call is made has room.
        Story.given(
          day,
          ...Array.from({ length: 10 }, (_, n) =>
            FollowUpCounted.make({ followUpId: FollowUpId.make(`target-old-${n}/comment`) }),
          ),
        ),
        Story.clock("2026-12-02T00:05:00Z"),
        runAgain,
        ...starterNow(),
        Story.then(
          followUp,
          FollowUpDayTurned.make({ attempt: 1, day: "2026-12-02" }),
          FollowUpCallStarted.make({ attempt: 1, idempotencyKey: "target-1/comment/1" }),
        ),
        Story.call(Responder.send, {}),
        Story.succeed(Responder.send, live),
        Story.then(
          SocialAccountDay.ref(socialAccountDayIdOf(mastodon, "2026-12-02")),
          FollowUpCounted.make({ followUpId }),
        ),
        Story.then(day),
        Story.then(
          followUp,
          FollowUpCallEnded.make({
            attempt: 1,
            outcome: live,
            after: { _tag: "Sent", platformPostId: "reply-1", permalink: null },
          }),
        ),
      ),
  );

  it.effect("stopped before the call was recorded, the run makes it: nothing went out", () =>
    story(
      ...dueNow,
      runAgain,
      ...starterNow(),
      Story.then(
        followUp,
        FollowUpCallStarted.make({ attempt: 1, idempotencyKey: "target-1/comment/1" }),
      ),
      Story.call(Responder.send, {}),
      Story.succeed(Responder.send, live),
      Story.then(day, FollowUpCounted.make({ followUpId })),
      Story.then(
        followUp,
        FollowUpCallEnded.make({
          attempt: 1,
          outcome: live,
          after: { _tag: "Sent", platformPostId: "reply-1", permalink: null },
        }),
      ),
    ),
  );
});
