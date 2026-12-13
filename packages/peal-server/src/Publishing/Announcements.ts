import type * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { InternalApi as AnalyticsInternalApi } from "peal-domain-analytics/InternalApi.api";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import type { Audience } from "peal-domain-notifications/Notice/Audience";
import { Kind } from "peal-domain-notifications/Notice/Kind";
import {
  Announcements,
  type Fact,
  type OnSocialAccount,
  type Party,
} from "peal-domain-publishing/Announcements";
import type { PostId } from "peal-domain-shared/Post.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { untrackRemoved } from "../Analytics/Reactions.ts";
import { type Issuing, issueNotice } from "../Notifications/Issue.ts";
import { publishEvent, type Publishing, type TellingData } from "../Webhooks/Publish.ts";

/** The platform of a social account, as its model knows it now; none once it is forgotten. */
const platformOf = (socialAccountId: SocialAccountId) =>
  Effect.flatMap(SocialAccountsInternalApi.Client, (accounts) =>
    accounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
      Effect.orDie,
      Effect.map((access) =>
        access === null || access._tag === "Unknown" ? null : access.platform,
      ),
    ),
  );

/** A post's social accounts, as the catalogue's `Target`. */
const withPlatform = (target: OnSocialAccount) =>
  Effect.map(platformOf(target.socialAccountId), (platform) => ({
    socialAccountId: target.socialAccountId,
    platform,
    targetId: target.targetId,
  }));

type PublishingNoticeInput =
  | {
      readonly _tag: "PostApprovalRequested";
      readonly postId: PostId;
      readonly scheduledAt: DateTime.Utc;
    }
  | {
      readonly _tag: "PostApproved";
      readonly postId: PostId;
      readonly by: Party;
      readonly late: boolean;
    }
  | { readonly _tag: "PostRejected" | "PostCommented"; readonly postId: PostId; readonly by: Party }
  | {
      readonly _tag: "PostPublished" | "PostUnconfirmed";
      readonly postId: PostId;
      readonly socialAccountId: SocialAccountId;
    }
  | {
      readonly _tag: "RecyclingEnded";
      readonly ruleId: string;
      readonly sourcePostId: PostId;
      readonly reason: string;
    }
  | { readonly _tag: "FeedStopped"; readonly feedId: string; readonly reason: string }
  | { readonly _tag: "FollowUpRuleStopped"; readonly ruleId: string; readonly reason: string };

const decodeKind = Schema.decodeUnknownEffect(Kind);

const audience = (over: Partial<Audience>): Audience => ({
  author: null,
  followers: [],
  except: null,
  everyoneWhoMayAct: false,
  ...over,
});

/**
 * Publishing's `Announcements`, over the other models' internal clients,
 * each command under an id made from the fact's event:
 *
 * - the webhook event of each fact that has one (`webhook:<eventId>`):
 *   `post.scheduled`, `post.unscheduled`, `post.cancelled`,
 *   `post.approval_requested`, `post.approved`, `post.changes_requested`,
 *   `post.unpublished`, `post.unpublish_failed`, `post.edited`,
 *   `post.edit_failed`;
 * - the notice of each fact that has one (`publishing:<fact>:<eventId>`):
 *   an approval asked or decided, a review comment, a post live or
 *   unconfirmed, a recycling rule, a feed or a follow-up rule stopped by
 *   itself; whoever did it is never told;
 * - a post taken off its platform: the inbox ends its thread
 *   (`removed:<eventId>`), analytics stops counting it
 *   (`removed:<targetId>`).
 */
export const AnnouncementsLive = Layer.effect(
  Announcements,
  Effect.gen(function* () {
    const inbox = yield* InboxInternalApi.Client;
    const context = yield* Effect.context<
      | Publishing
      | Issuing
      | Domain.Api.ClientKey<"inbox-internal">
      | Domain.Api.ClientKey<"analytics-internal">
      | Domain.Api.ClientKey<"social-accounts-internal">
      | typeof AnalyticsInternalApi.Client.Identifier
      | typeof SocialAccountsInternalApi.Client.Identifier
    >();

    const tell = (
      fact: Fact,
      type: string,
      resourceId: string,
      socialAccountIds: ReadonlyArray<SocialAccountId>,
      data: TellingData,
    ) =>
      publishEvent({
        eventId: fact.eventId,
        workspaceId: fact.workspaceId,
        occurredAt: fact.occurredAt,
        resourceId,
        socialAccountIds,
        type,
        data,
      });

    const notice = (
      fact: Fact,
      name: string,
      kind: PublishingNoticeInput,
      who: Partial<Audience> = {},
    ) =>
      Effect.flatMap(decodeKind(kind).pipe(Effect.orDie), (decoded) =>
        issueNotice({
          noticeId: `publishing:${name}:${fact.eventId}`,
          workspaceId: fact.workspaceId,
          kind: decoded,
          audience: audience(who),
        }),
      );

    const ids = (targets: ReadonlyArray<OnSocialAccount>) =>
      targets.map((each) => each.socialAccountId);

    const announce = Effect.fn("Publishing.announce")(function* (fact: Fact) {
      return yield* Match.valueTags(fact, {
        Scheduled: (f) =>
          Effect.forEach(f.targets, withPlatform, { concurrency: 1 }).pipe(
            Effect.flatMap((targets) =>
              tell(f, "post.scheduled", f.postId, ids(f.targets), {
                postId: f.postId,
                scheduledAt: f.scheduledAt,
                timeZone: f.timeZone,
                targets,
              }),
            ),
          ),
        Unscheduled: (f) =>
          tell(f, "post.unscheduled", f.postId, ids(f.targets), {
            postId: f.postId,
          }),
        Cancelled: (f) =>
          Effect.forEach(f.targets, withPlatform, { concurrency: 1 }).pipe(
            Effect.flatMap((targets) =>
              tell(f, "post.cancelled", f.postId, ids(f.targets), {
                postId: f.postId,
                cancelledAt: f.occurredAt,
                scope: "post",
                targets,
              }),
            ),
          ),
        ApprovalRequested: (f) =>
          tell(f, "post.approval_requested", f.postId, ids(f.targets), {
            postId: f.postId,
            scheduledAt: f.scheduledAt,
          }).pipe(
            Effect.andThen(
              notice(
                f,
                "approvalRequested",
                { _tag: "PostApprovalRequested", postId: f.postId, scheduledAt: f.scheduledAt },
                { author: f.authorId, except: f.requestedBy },
              ),
            ),
          ),
        Approved: (f) =>
          tell(f, "post.approved", f.postId, ids(f.targets), {
            postId: f.postId,
            by: f.by,
            late: f.late,
          }).pipe(
            Effect.andThen(
              notice(
                f,
                "approved",
                { _tag: "PostApproved", postId: f.postId, by: f.by, late: f.late },
                { author: f.authorId, except: f.decidedBy },
              ),
            ),
          ),
        ChangesRequested: (f) =>
          tell(f, "post.changes_requested", f.postId, ids(f.targets), {
            postId: f.postId,
            by: f.by,
          }).pipe(
            Effect.andThen(
              notice(
                f,
                "changesRequested",
                { _tag: "PostRejected", postId: f.postId, by: f.by },
                { author: f.authorId, except: f.decidedBy },
              ),
            ),
          ),
        Commented: (f) =>
          notice(
            f,
            "commented",
            { _tag: "PostCommented", postId: f.postId, by: f.by },
            { author: f.authorId, except: f.commenter },
          ),
        Finished: (f) =>
          Effect.forEach(
            f.targets,
            (target) =>
              Effect.map(platformOf(target.socialAccountId), (platform) => ({
                socialAccountId: target.socialAccountId,
                platform,
                targetId: target.targetId,
                status: target.status,
                failureReason: target.failureReason,
                permalink: target.permalink,
              })),
            { concurrency: 1 },
          ).pipe(
            Effect.flatMap((targets) =>
              tell(
                f,
                "post.finished",
                f.postId,
                f.targets.map((target) => target.socialAccountId),
                {
                  postId: f.postId,
                  finishedAt: f.occurredAt,
                  outcome: f.outcome,
                  round: f.round,
                  targets,
                },
              ),
            ),
          ),
        Live: (f) =>
          notice(
            f,
            "live",
            {
              _tag: "PostPublished",
              postId: f.postId,
              socialAccountId: f.target.socialAccountId,
            },
            { author: f.authorId },
          ),
        Unconfirmed: (f) =>
          notice(
            f,
            "unconfirmed",
            {
              _tag: "PostUnconfirmed",
              postId: f.postId,
              socialAccountId: f.target.socialAccountId,
            },
            { author: f.authorId },
          ),
        Unpublished: (f) =>
          withPlatform(f.target).pipe(
            Effect.flatMap((target) =>
              tell(f, "post.unpublished", f.postId, [f.target.socialAccountId], {
                postId: f.postId,
                ...target,
                alreadyGone: f.alreadyGone,
                removedAt: f.occurredAt,
              }),
            ),
            Effect.andThen(
              inbox
                .EndThread(
                  { threadId: ThreadId.make(f.target.targetId), reason: "removed" },
                  { commandId: `removed:${f.eventId}` },
                )
                .pipe(Effect.orDie),
            ),
            Effect.andThen(untrackRemoved(f.target.targetId)),
          ),
        UnpublishFailed: (f) =>
          withPlatform(f.target).pipe(
            Effect.flatMap((target) =>
              tell(f, "post.unpublish_failed", f.postId, [f.target.socialAccountId], {
                postId: f.postId,
                ...target,
                code: f.code,
                failedAt: f.occurredAt,
              }),
            ),
          ),
        Edited: (f) =>
          withPlatform(f.target).pipe(
            Effect.flatMap((target) =>
              tell(f, "post.edited", f.postId, [f.target.socialAccountId], {
                postId: f.postId,
                ...target,
                editedAt: f.occurredAt,
                part: f.part,
              }),
            ),
          ),
        EditFailed: (f) =>
          withPlatform(f.target).pipe(
            Effect.flatMap((target) =>
              tell(f, "post.edit_failed", f.postId, [f.target.socialAccountId], {
                postId: f.postId,
                ...target,
                code: f.code,
                failedAt: f.occurredAt,
                part: f.part,
              }),
            ),
          ),
        RecyclingEnded: (f) =>
          notice(f, "recyclingEnded", {
            _tag: "RecyclingEnded",
            ruleId: f.ruleId,
            sourcePostId: f.sourcePostId,
            reason: f.reason,
          }),
        FeedStopped: (f) =>
          notice(f, "feedStopped", {
            _tag: "FeedStopped",
            feedId: f.feedId,
            reason: f.reason,
          }),
        FollowUpRuleStopped: (f) =>
          notice(f, "followUpRuleStopped", {
            _tag: "FollowUpRuleStopped",
            ruleId: f.ruleId,
            reason: f.reason,
          }),
      });
    });

    return Announcements.of({ announce: (fact) => announce(fact).pipe(Effect.provide(context)) });
  }),
);
