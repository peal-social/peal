import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ArticleId } from "../Article/Article.id.ts";
import { Absent, Live, Unknown } from "./Call.ts";
import { BadRequest } from "./BadRequest.rejection.ts";
import { MediaRejected } from "./MediaRejected.rejection.ts";
import { PlatformUnavailable } from "./PlatformUnavailable.rejection.ts";
import { RateLimited } from "./RateLimited.rejection.ts";
import { TokenExpired } from "./TokenExpired.rejection.ts";

/**
 * One call about an article's post on its site. Ids only: the adapter reads
 * what to send from the internal `Outgoing` view, so no article's text
 * travels in a saga's payload or a call. Whatever the adapter sends is
 * derived from `idempotencyKey` and `startedAt`, which every run of the
 * call shares; `since` is where a search starts.
 */
const CallArgs = {
  socialAccountId: SocialAccountId,
  articleId: ArticleId,
  idempotencyKey: Schema.String,
  startedAt: Schema.DateTimeUtc,
  since: Schema.DateTimeUtc,
};

/** A change of the post already on the site. */
const ChangeArgs = {
  socialAccountId: SocialAccountId,
  articleId: ArticleId,
  platformPostId: Schema.String,
  change: Schema.Int,
};

const Refusals = [PlatformUnavailable, RateLimited, TokenExpired, MediaRejected, BadRequest];

/**
 * The websites (WordPress, WordPress.com, DEV, Hashnode), reached by the
 * server's adapters through the social accounts model's gate: one call at a time
 * per social account, across the pool, where the old server held an advisory lock
 * per social account, two per process. A call the gate does not take is
 * `PlatformUnavailable` with code `siteBusy`; one it took and lost is
 * `Unknown` for `publish`, and an error for the searches.
 *
 * - `publish` sends the files the post shows that the site has not taken
 *   yet (the server keeps which, so a file goes once across attempts and
 *   updates), finds or makes its terms, then makes the post with one
 *   request. Live, with the site's id and address; Unknown when that
 *   request may have reached the site unanswered; refused, nothing made.
 * - `resume` is asked for a publish call a run began and never saw end. It
 *   never makes a post: it searches the site for the one the call may have
 *   made since `startedAt` (by title, or by body where the site rewrites
 *   titles), and answers Live (`found`) for exactly one, Unknown otherwise
 *   (`severalOnSite` for several, `interrupted` for none or a search that
 *   failed). A post another article holds is not this one's: the model
 *   checks that when the call ends (`SitePost`).
 * - `find` searches, before a new round sends anything, for the post an
 *   earlier round's call may have made since `since`: Live (`found`),
 *   Absent (none, so the article is sent), or Unknown `severalOnSite`.
 * - `unpublish` takes the post off the site (WordPress's trash; DEV's
 *   unpublished draft); a post gone already is done. `update` sends the
 *   article's pending update over the post, files and all. Both are safe
 *   to make twice.
 */
export class Site extends Domain.ExternalSystem(
  "Site",
  {
    publish: { args: CallArgs, success: Schema.Union([Live, Unknown]), error: Refusals },
    resume: { args: CallArgs, success: Schema.Union([Live, Unknown]), error: Refusals },
    find: { args: CallArgs, success: Schema.Union([Live, Absent, Unknown]), error: Refusals },
    unpublish: { args: ChangeArgs, error: Refusals },
    update: { args: ChangeArgs, error: Refusals },
  },
  {
    description:
      "The websites, through the social accounts' gate: make an article's post once, find what became of a call, or change the post on the site.",
  },
) {}
