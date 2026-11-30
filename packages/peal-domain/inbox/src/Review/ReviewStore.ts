import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * The reviews of the workspace's business locations as Google gave them
 * (stars, text, times, the reviewer's shown name or none when anonymous, a
 * photo count, never the photos; the location's reply as Google shows it),
 * outside the model: facts, not decisions. The server's reviews sweep
 * writes it through the social accounts' gate (hourly while a review changed in
 * the last week, six-hourly otherwise; Google's 429 puts a location off as
 * long as `Retry-After` says, an hour at least); the `ReviewLookup`
 * middleware and the inbox's queries read it.
 *
 * Its contract, which every implementation keeps:
 *
 * - **Google bounds keeping at 30 days.** A review is kept 29 days from its
 *   own `updateTime`, never from a read, so no version is held 30 days;
 *   `purge` deletes those past it, and the reviews of a location no read
 *   reached in that time, and is run hourly by the sweep.
 * - **Only a complete read deletes.** A read lists back to 29 days ago (50
 *   a page, 10 pages); past its pages, or a review it cannot read, it is
 *   not complete, and then deletes nothing it did not see.
 * - **A read settles replies in doubt.** A read that began after a reply
 *   was left in doubt sends `SettleReviewReply` for it, by whether the
 *   location's reply is its text, trimmed.
 * - **Departures delete at once.** `forgetSocialAccount` (a location's social account
 *   left) and `removeWorkspace` delete everything they name.
 * - **Nothing here reaches a log, a trace, an event or a payload**: never
 *   stars nor text, as an event outlives the 29 days.
 */
export class ReviewStore extends Context.Service<
  ReviewStore,
  {
    readonly purge: (now: DateTime.Utc) => Effect.Effect<void>;
    readonly forgetSocialAccount: (socialAccountId: SocialAccountId) => Effect.Effect<void>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Inbox/ReviewStore") {}

/** A store in memory that records what it was asked, for stories. */
export const memoryReviewStore = () => {
  const calls: Array<string> = [];
  const layer = Layer.succeed(ReviewStore, {
    purge: () => Effect.void,
    forgetSocialAccount: (socialAccountId) => Effect.sync(() => void calls.push(`forgetSocialAccount:${socialAccountId}`)),
    removeWorkspace: (workspaceId) => Effect.sync(() => void calls.push(`removeWorkspace:${workspaceId}`)),
  });
  return { layer, calls };
};
