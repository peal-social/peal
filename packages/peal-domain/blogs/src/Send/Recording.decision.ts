import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import { countsAsRateLimited } from "peal-domain-shared/Send";
import { Article } from "../Article/Article.aggregate.ts";
import { callOf } from "../Article/State.ts";
import type { After, Settlement } from "./Call.ts";
import { ArticleSettled, CallEnded, EndCall, SitePostClaimed } from "./EndCall.command.ts";
import { countsAsUnavailable, type Next, nextAfter } from "./Retries.ts";
import { SitePost } from "./SitePost.aggregate.ts";
import { sitePostIdOf } from "./SitePost.id.ts";

const stopped: After = { _tag: "Stop" };

/**
 * What follows a search: a refusal that waiting may lift is tried again;
 * any other, or one waiting did not lift before the round ran out, leaves
 * the article to check (`searchRefused`), never failed, since the earlier
 * round's post may be on the site.
 */
const afterFind = (next: Next): Next =>
  next._tag === "Failed" ? { _tag: "Unconfirmed", reason: "searchRefused" } : next;

/**
 * Record how a call ended, as one decision across the article and the
 * site's post it names, if any: the call ends, the round may settle, and a
 * post the site holds is claimed for the article in the same commit. A post
 * another article holds already is not taken: this article is left to
 * check (`severalOnSite`), so two articles never both say they are one
 * post, and nothing is sent again.
 */
export class Recording extends Domain.Decision(EndCall, {
  reads: { article: Article, post: SitePost },
  keyOf: (cmd) => ({
    article: cmd.articleId,
    post:
      cmd.outcome._tag === "Live"
        ? [sitePostIdOf(cmd.socialAccountId, cmd.outcome.platformPostId)]
        : [],
  }),
  decide: ({ article, post }, cmd, { now }) => {
    const s = article.state;
    if (s._tag !== "Created" || s.status._tag !== "Publishing" || s.round !== cmd.round) return [];
    const call = callOf(s, cmd.round, cmd.attempt);
    if (call === undefined || call.outcome !== null) return [];
    const earlier = s.calls.filter(
      (each) => each.round === cmd.round && each.attempt !== cmd.attempt,
    );
    const counted = nextAfter(cmd.outcome, {
      rateLimited: earlier.filter((each) => countsAsRateLimited(each.outcome)).length,
      unavailable: earlier.filter((each) => countsAsUnavailable(each.outcome)).length,
      sinceDue: Duration.max(DateTime.distance(s.status.dueAt, now), Duration.zero),
    });
    const claimed = post[0];
    const takenByAnother =
      claimed !== undefined &&
      claimed.state._tag === "Claimed" &&
      claimed.state.articleId !== cmd.articleId;
    const next: Next = call.kind === "find" ? afterFind(counted) : counted;
    const decided: Next =
      next._tag === "Live" && takenByAnother
        ? { _tag: "Unconfirmed", reason: "severalOnSite" }
        : next;
    const ended = (after: After) =>
      article.record(
        CallEnded.make({ round: cmd.round, attempt: cmd.attempt, outcome: cmd.outcome, after }),
      );
    // Since when a post may be on the site unfound, once the round is over.
    const toCheck = cmd.outcome._tag === "Absent" ? null : s.toCheck;
    const settle = (settlement: Settlement, check: DateTime.Utc | null) => [
      ended(stopped),
      article.record(
        ArticleSettled.make({ round: cmd.round, settlement, toCheck: check, released: s.held }),
      ),
    ];
    switch (decided._tag) {
      case "Next":
        return [ended({ _tag: "Next" })];
      case "Retry":
        return [ended({ _tag: "Retry", delayMillis: Duration.toMillis(decided.delay) })];
      case "Failed":
        return settle({ _tag: "Failed", reason: decided.reason, code: decided.code }, toCheck);
      case "Unconfirmed":
        return settle(
          { _tag: "Unconfirmed", reason: decided.reason, attemptedAt: call.startedAt },
          toCheck ?? (call.kind === "find" ? call.since : call.startedAt),
        );
      case "Live": {
        const live = cmd.outcome._tag === "Live" ? cmd.outcome : undefined;
        if (live === undefined) return [];
        return [
          ...settle(
            {
              _tag: "Published",
              platformPostId: live.platformPostId,
              permalink: live.permalink,
              publishedAt: now,
            },
            null,
          ),
          ...(claimed !== undefined && claimed.state._tag === "Free"
            ? [claimed.record(SitePostClaimed.make({ articleId: cmd.articleId }))]
            : []),
        ];
      }
    }
  },
  reply: ({ article }) => {
    const s = article;
    if (s._tag !== "Created") return { after: stopped };
    const last = s.calls.at(-1);
    return { after: last?.after ?? stopped };
  },
}) {}
