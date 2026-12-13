import type * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
      switch (fact._tag) {
        case "Scheduled":
          return yield* tell(fact, "post.scheduled", fact.postId, ids(fact.targets), {
            postId: fact.postId,
            scheduledAt: fact.scheduledAt,
            timeZone: fact.timeZone,
            targets: yield* Effect.forEach(fact.targets, withPlatform, { concurrency: 1 }),
          });
        case "Unscheduled":
          return yield* tell(fact, "post.unscheduled", fact.postId, ids(fact.targets), {
            postId: fact.postId,
          });
        case "Cancelled":
          return yield* tell(fact, "post.cancelled", fact.postId, ids(fact.targets), {
            postId: fact.postId,
            cancelledAt: fact.occurredAt,
            scope: "post",
            targets: yield* Effect.forEach(fact.targets, withPlatform, { concurrency: 1 }),
          });
        case "ApprovalRequested":
          yield* tell(fact, "post.approval_requested", fact.postId, ids(fact.targets), {
            postId: fact.postId,
            scheduledAt: fact.scheduledAt,
          });
          return yield* notice(
            fact,
            "approvalRequested",
            { _tag: "PostApprovalRequested", postId: fact.postId, scheduledAt: fact.scheduledAt },
            { author: fact.authorId, except: fact.requestedBy },
          );
        case "Approved":
          yield* tell(fact, "post.approved", fact.postId, ids(fact.targets), {
            postId: fact.postId,
            by: fact.by,
            late: fact.late,
          });
          return yield* notice(
            fact,
            "approved",
            { _tag: "PostApproved", postId: fact.postId, by: fact.by, late: fact.late },
            { author: fact.authorId, except: fact.decidedBy },
          );
        case "ChangesRequested":
          yield* tell(fact, "post.changes_requested", fact.postId, ids(fact.targets), {
            postId: fact.postId,
            by: fact.by,
          });
          return yield* notice(
            fact,
            "changesRequested",
            { _tag: "PostRejected", postId: fact.postId, by: fact.by },
            { author: fact.authorId, except: fact.decidedBy },
          );
        case "Commented":
          return yield* notice(
            fact,
            "commented",
            { _tag: "PostCommented", postId: fact.postId, by: fact.by },
            { author: fact.authorId, except: fact.commenter },
          );
        case "Finished":
          return yield* tell(
            fact,
            "post.finished",
            fact.postId,
            fact.targets.map((target) => target.socialAccountId),
            {
              postId: fact.postId,
              finishedAt: fact.occurredAt,
              outcome: fact.outcome,
              round: fact.round,
              targets: yield* Effect.forEach(
                fact.targets,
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
              ),
            },
          );
        case "Live":
          return yield* notice(
            fact,
            "live",
            {
              _tag: "PostPublished",
              postId: fact.postId,
              socialAccountId: fact.target.socialAccountId,
            },
            { author: fact.authorId },
          );
        case "Unconfirmed":
          return yield* notice(
            fact,
            "unconfirmed",
            {
              _tag: "PostUnconfirmed",
              postId: fact.postId,
              socialAccountId: fact.target.socialAccountId,
            },
            { author: fact.authorId },
          );
        case "Unpublished": {
          const target = yield* withPlatform(fact.target);
          yield* tell(fact, "post.unpublished", fact.postId, [fact.target.socialAccountId], {
            postId: fact.postId,
            ...target,
            alreadyGone: fact.alreadyGone,
            removedAt: fact.occurredAt,
          });
          yield* inbox
            .EndThread(
              { threadId: ThreadId.make(fact.target.targetId), reason: "removed" },
              { commandId: `removed:${fact.eventId}` },
            )
            .pipe(Effect.orDie);
          return yield* untrackRemoved(fact.target.targetId);
        }
        case "UnpublishFailed":
          return yield* tell(
            fact,
            "post.unpublish_failed",
            fact.postId,
            [fact.target.socialAccountId],
            {
              postId: fact.postId,
              ...(yield* withPlatform(fact.target)),
              code: fact.code,
              failedAt: fact.occurredAt,
            },
          );
        case "Edited":
          return yield* tell(fact, "post.edited", fact.postId, [fact.target.socialAccountId], {
            postId: fact.postId,
            ...(yield* withPlatform(fact.target)),
            editedAt: fact.occurredAt,
            part: fact.part,
          });
        case "EditFailed":
          return yield* tell(fact, "post.edit_failed", fact.postId, [fact.target.socialAccountId], {
            postId: fact.postId,
            ...(yield* withPlatform(fact.target)),
            code: fact.code,
            failedAt: fact.occurredAt,
            part: fact.part,
          });
        case "RecyclingEnded":
          return yield* notice(fact, "recyclingEnded", {
            _tag: "RecyclingEnded",
            ruleId: fact.ruleId,
            sourcePostId: fact.sourcePostId,
            reason: fact.reason,
          });
        case "FeedStopped":
          return yield* notice(fact, "feedStopped", {
            _tag: "FeedStopped",
            feedId: fact.feedId,
            reason: fact.reason,
          });
        case "FollowUpRuleStopped":
          return yield* notice(fact, "followUpRuleStopped", {
            _tag: "FollowUpRuleStopped",
            ruleId: fact.ruleId,
            reason: fact.reason,
          });
      }
    });

    return Announcements.of({ announce: (fact) => announce(fact).pipe(Effect.provide(context)) });
  }),
);
