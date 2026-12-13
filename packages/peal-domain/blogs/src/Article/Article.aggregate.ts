import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { memberWith, type Permission } from "peal-domain-shared/Permission";
import {
  ArticleUnpublished,
  ArticleUpdated,
  ChangeFailed,
  EndChange,
} from "../Change/EndChange.command.ts";
import { UnpublishArticle, UnpublishRequested } from "../Change/UnpublishArticle.command.ts";
import { UpdateArticle, UpdateRequested } from "../Change/UpdateArticle.command.ts";
import { SiteSocialAccount } from "../Clearance/SiteSocialAccount.context.ts";
import {
  changeLiveArticles,
  createArticles,
  deleteArticles,
  scheduleArticles,
  updateArticles,
} from "../Permissions.ts";
import { isTooLate, type Schedule, scheduleOf } from "../Schedule/Schedule.ts";
import { idempotencyKeyOf } from "../Send/Call.ts";
import { ArticleSettled, CallEnded } from "../Send/EndCall.command.ts";
import { CallStarted, StartCall } from "../Send/StartCall.command.ts";
import { ArticleId } from "./Article.id.ts";
import { ArticleNotFound } from "./ArticleNotFound.rejection.ts";
import { CallInFlight } from "./CallInFlight.rejection.ts";
import { assetsShown } from "./Content.ts";
import {
  ArticleCreated,
  ArticleExists,
  CreateArticle,
  SiteNotFound,
} from "./CreateArticle.command.ts";
import { ArticleDeleted, DeleteArticle } from "./DeleteArticle.command.ts";
import { ArticleEdited, EditArticle } from "./EditArticle.command.ts";
import { EraseArticle } from "./EraseArticle.command.ts";
import { AssetForgotten, ForgetAsset } from "./ForgetAsset.command.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { readiness } from "./Readiness.ts";
import { RetryArticle } from "./RetryArticle.command.ts";
import { ArticleScheduled, ScheduleArticle } from "./ScheduleArticle.command.ts";
import { ArticleMissed, PublishingStarted, StartPublishing } from "./StartPublishing.command.ts";
import {
  ArticleState,
  callOf,
  evolveAll,
  hasCallInFlight,
  standingOf,
  type Written,
} from "./State.ts";
import { ArticleUnscheduled, UnscheduleArticle } from "./UnscheduleArticle.command.ts";

/** The article, or ArticleNotFound: deleted or never written. */
const found = (s: ArticleState, articleId: ArticleId): Written | ArticleNotFound =>
  s._tag === "Created" ? s : ArticleNotFound.make({ articleId });

const invalid = (s: Written, action: string) =>
  InvalidTransition.make({ status: s.status._tag, action });

const memberOf = (s: Written, permission: Permission) => memberWith(permission, s.workspaceId);

/** Every file the article holds of the library: for a send, and for an update under way. */
export const heldBy = (s: Written) => [
  ...s.held,
  ...(s.change?._tag === "Update" ? s.change.held.filter((id) => !s.held.includes(id)) : []),
];

/** When Peal sends an article due at `schedule`: then, or at once for a site that publishes it at its time itself. */
const sendAtOf = (s: Written, schedule: Schedule, now: DateTime.Utc) =>
  s.content.siteStatus === "future" ? now : schedule.at;

/**
 * An article and every call made to its site for it. Its rules hold here,
 * one command at a time: a member's change against its sending, a deletion
 * refused while a call is in flight, the revision and round that fence a
 * stale deadline or run, the journal that never lets a call that may have
 * made the site's post be made again. Each call is recorded before it
 * leaves (`CallStarted`) and when it ends (`CallEnded`, decided with the
 * site's post by `Recording`).
 */
export class Article extends Domain.Aggregate(
  "Article",
  {
    id: ArticleId,
    state: ArticleState,
    initial: { _tag: "Absent" },
    events: [CallEnded, ArticleSettled],
    commands: [
      CreateArticle,
      EditArticle,
      ScheduleArticle,
      RetryArticle,
      UnscheduleArticle,
      DeleteArticle,
      EraseArticle,
      ForgetAsset,
      StartPublishing,
      StartCall,
      UnpublishArticle,
      UpdateArticle,
      EndChange,
    ],
    keyOf: (command) => command.articleId,
    decide: {
      CreateArticle: Effect.fn(function* (s, cmd) {
        const actor = yield* memberWith(createArticles, cmd.workspaceId);
        if (s._tag !== "Absent") return yield* ArticleExists.make({ articleId: cmd.articleId });
        const site = yield* SiteSocialAccount;
        if (site._tag !== "Found" || site.workspaceId !== cmd.workspaceId) {
          return yield* SiteNotFound.make({ socialAccountId: cmd.socialAccountId });
        }

        // An application's article has no author: no person wrote it.
        const person = actor.via === undefined || actor.via._tag === "Session";
        return [
          ArticleCreated.make({
            workspaceId: cmd.workspaceId,
            socialAccountId: cmd.socialAccountId,
            platform: site.platform,
            authorId: person ? actor.userId : null,
            content: cmd.content,
          }),
        ];
      }),
      EditArticle: Effect.fn(function* (s, cmd) {
        const article = found(s, cmd.articleId);
        if (article._tag !== "Created") return yield* article;
        yield* memberOf(article, updateArticles);
        if (article.status._tag !== "Draft" && article.status._tag !== "Failed")
          return yield* invalid(article, "edit");

        return [ArticleEdited.make({ content: cmd.content })];
      }),
      ScheduleArticle: Effect.fn(function* (s, cmd, { now }) {
        const article = found(s, cmd.articleId);
        if (article._tag !== "Created") return yield* article;
        yield* memberOf(article, scheduleArticles);
        const { status } = article;
        if (status._tag !== "Draft" && status._tag !== "Scheduled" && status._tag !== "Failed") {
          return yield* invalid(article, "schedule");
        }
        const asked = scheduleOf(cmd.when, now);
        const schedule = asked ?? { at: now, timeZone: cmd.when.timeZone };
        const held = yield* readiness(article.content, article.platform, schedule, now, {
          extra: asked === undefined ? [{ _tag: "timeInPast" }] : [],
        });

        return [
          ArticleScheduled.make({
            schedule,
            sendAt: sendAtOf(article, schedule, now),
            revision: article.revision + 1,
            round: status._tag === "Failed" ? article.round + 1 : article.round,
            held,
          }),
        ];
      }),
      RetryArticle: Effect.fn(function* (s, cmd, { now }) {
        const article = found(s, cmd.articleId);
        if (article._tag !== "Created") return yield* article;
        yield* memberOf(article, scheduleArticles);
        const { status } = article;
        if (status._tag !== "Failed" && status._tag !== "Unconfirmed")
          return yield* invalid(article, "retry");
        const schedule = { at: now, timeZone: status.schedule.timeZone };
        const held = yield* readiness(article.content, article.platform, schedule, now);

        return [
          ArticleScheduled.make({
            schedule,
            sendAt: now,
            revision: article.revision + 1,
            round: article.round + 1,
            held,
          }),
        ];
      }),
      UnscheduleArticle: Effect.fn(function* (s, cmd) {
        const article = found(s, cmd.articleId);
        if (article._tag !== "Created") return yield* article;
        yield* memberOf(article, scheduleArticles);
        if (article.status._tag !== "Scheduled") return yield* invalid(article, "unschedule");

        return [
          ArticleUnscheduled.make({ revision: article.revision + 1, released: article.held }),
        ];
      }),
      DeleteArticle: Effect.fn(function* (s, cmd) {
        const article = found(s, cmd.articleId);
        if (article._tag !== "Created") return yield* article;
        yield* memberOf(article, deleteArticles);
        if (hasCallInFlight(article)) return yield* CallInFlight.make();

        return [ArticleDeleted.make({ released: heldBy(article) })];
      }),
      EraseArticle: Effect.fn(function* (s) {
        if (s._tag !== "Created") return [];
        if (hasCallInFlight(s)) return yield* CallInFlight.make();

        return [ArticleDeleted.make({ released: heldBy(s) })];
      }),
      ForgetAsset: (s, cmd) => {
        if (s._tag !== "Created") return [];
        const { _tag } = s.status;
        const mayStillBeSent = _tag === "Draft" || _tag === "Failed" || _tag === "Unconfirmed";
        return mayStillBeSent && assetsShown(s.content).includes(cmd.assetId)
          ? [AssetForgotten.make({ assetId: cmd.assetId })]
          : [];
      },
      StartPublishing: (s, cmd, { now }) => {
        if (s._tag !== "Created" || s.status._tag !== "Scheduled") return [];
        if (s.revision !== cmd.revision || s.round !== cmd.round) return [];
        const { sendAt } = s.status;
        if (DateTime.isLessThan(now, sendAt)) return [];
        return isTooLate(sendAt, now)
          ? [ArticleMissed.make({ revision: cmd.revision, round: cmd.round, released: s.held })]
          : [PublishingStarted.make({ revision: cmd.revision, round: cmd.round, dueAt: sendAt })];
      },
      StartCall: (s, cmd, { now }) => {
        if (s._tag !== "Created" || s.status._tag !== "Publishing" || s.round !== cmd.round)
          return [];
        if (callOf(s, cmd.round, cmd.attempt) !== undefined || hasCallInFlight(s)) return [];
        // While a post of an earlier round may be on the site unfound, the
        // call looks for it; it is sent only once a search found none.
        return [
          CallStarted.make({
            round: cmd.round,
            attempt: cmd.attempt,
            kind: s.toCheck === null ? "publish" : "find",
            since: s.toCheck ?? now,
            idempotencyKey: idempotencyKeyOf(cmd.articleId, cmd.round, cmd.attempt),
          }),
        ];
      },
      UnpublishArticle: Effect.fn(function* (s, cmd) {
        const article = found(s, cmd.articleId);
        if (article._tag !== "Created") return yield* article;
        yield* memberOf(article, changeLiveArticles);
        const { status } = article;
        if (
          status._tag !== "Published" ||
          status.unpublishedAt !== null ||
          article.change !== null
        ) {
          return yield* invalid(article, "unpublish");
        }

        return [UnpublishRequested.make({ change: article.changes + 1 })];
      }),
      UpdateArticle: Effect.fn(function* (s, cmd, { now }) {
        const article = found(s, cmd.articleId);
        if (article._tag !== "Created") return yield* article;
        yield* memberOf(article, changeLiveArticles);
        const { status } = article;
        if (
          status._tag !== "Published" ||
          status.unpublishedAt !== null ||
          article.change !== null
        ) {
          return yield* invalid(article, "update");
        }
        // Already on the site: it keeps the time it went out at.
        const held = yield* readiness(cmd.content, article.platform, status.schedule, now, {
          siteTime: false,
        });

        return [UpdateRequested.make({ change: article.changes + 1, content: cmd.content, held })];
      }),
      EndChange: (s, cmd) => {
        if (s._tag !== "Created" || s.change === null || s.change.change !== cmd.change) return [];
        const released = s.change._tag === "Update" ? s.change.held : [];
        if (cmd.outcome._tag !== "Done")
          return [ChangeFailed.make({ change: cmd.change, outcome: cmd.outcome, released })];
        return s.change._tag === "Unpublish"
          ? [ArticleUnpublished.make({ change: cmd.change })]
          : [ArticleUpdated.make({ change: cmd.change, released })];
      },
    },
    evolve: evolveAll,
    reply: {
      CreateArticle: standingOf,
      EditArticle: standingOf,
      ScheduleArticle: standingOf,
      RetryArticle: standingOf,
      UnscheduleArticle: standingOf,
      DeleteArticle: standingOf,
      UnpublishArticle: standingOf,
      UpdateArticle: standingOf,
      StartCall: (s, events) => {
        const started = events.find((event) => event._tag === "CallStarted");
        const stop = { call: { _tag: "Stop" as const } };
        if (started === undefined || started._tag !== "CallStarted" || s._tag !== "Created")
          return stop;
        const call = callOf(s, started.round, started.attempt);
        return call === undefined
          ? stop
          : {
              call: {
                _tag: "Go" as const,
                kind: call.kind,
                startedAt: call.startedAt,
                since: call.since,
                idempotencyKey: started.idempotencyKey,
              },
            };
      },
    },
  },
  {
    description:
      "An article for one of a workspace's websites: what it says, its time, where it stands, and every call made to its site for it.",
  },
) {}
