import * as Duration from "effect/Duration";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { UserId } from "peal-domain-shared/User.id";
// The ways a platform refuses a call, as `Target.ts` names them (not imported: `Target.ts` imports this file).
const RefusalKind = Schema.Literals([
  "PlatformUnavailable",
  "RateLimited",
  "TokenExpired",
  "MediaRejected",
  "BadRequest",
]);
import { rateLimit, unavailableBackoff } from "../Send/Retries.ts";

// From packages/peal-server/src/publishing/domain/live-post-change.ts and
// removal-decision.ts on main.

/** One change asked of a live target, `<targetId>/change/<n>`: one run of `ChangeTarget` each. */
export const ChangeId = Schema.String.pipe(Schema.brand("ChangeId"));
export type ChangeId = typeof ChangeId.Type;

export const changeIdOf = (targetId: PostTargetId, n: number): ChangeId =>
  ChangeId.make(`${targetId}/change/${n}`);

/**
 * What a change does to a post live on a social account: `unpublish` deletes it
 * from the platform, every part of it, the last first; `edit` replaces the
 * text of one of its parts; `pin`/`unpin` pin or unpin the post; `commentsEnabled`
 * toggles comments on or off; `metadata` updates platform metadata (such as
 * YouTube title, description, tags, visibility, playlist). Stored: add, never rename.
 */
export const ChangeKind = Schema.Literals([
  "unpublish",
  "edit",
  "pin",
  "unpin",
  "commentsEnabled",
  "metadata",
]);
export type ChangeKind = typeof ChangeKind.Type;

/** Live metadata fields that may be updated on a published post where the platform supports them. */
export const LiveMetadata = Schema.Struct({
  title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(5000))),
  tags: Schema.Array(Schema.String.check(Schema.isMaxLength(100)))
    .check(Schema.isMaxLength(50))
    .pipe(Schema.optionalKey),
  categoryId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(32))),
  privacy: Schema.optionalKey(Schema.Literals(["public", "unlisted", "private"])),
  playlistId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  madeForKids: Schema.optionalKey(Schema.Boolean),
  embeddable: Schema.optionalKey(Schema.Boolean),
  defaultLanguage: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(32))),
  boardId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  boardSectionId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
  link: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
}).check(
  Schema.makeFilter((metadata) => Object.values(metadata).some((value) => value !== undefined), {
    expected: "at least one metadata field to update",
  }),
);
export type LiveMetadata = typeof LiveMetadata.Type;

/** A live part to delete or edit: its place in the post, and the platform's id for it. Never content. */
export const PartToChange = Schema.Struct({ index: Schema.Int, platformPostId: Schema.String });
export type PartToChange = typeof PartToChange.Type;

/**
 * How one call changing a part ended: the part is off the platform
 * (`Removed`, `alreadyGone` when the platform had no such post), it shows
 * the edit's text (`Edited`), or the platform refused. Stored: add, never
 * rename.
 */
export const ChangeOutcome = Schema.Union([
  Schema.TaggedStruct("Removed", { alreadyGone: Schema.Boolean }),
  Schema.TaggedStruct("Edited", {}),
  Schema.TaggedStruct("Pinned", {}),
  Schema.TaggedStruct("Unpinned", {}),
  Schema.TaggedStruct("CommentsUpdated", { enabled: Schema.Boolean }),
  Schema.TaggedStruct("MetadataUpdated", {}),
  Schema.TaggedStruct("Refused", {
    refusal: RefusalKind,
    code: Schema.NullOr(Schema.String),
    retryAfterMillis: Schema.NullOr(Schema.Int),
  }),
]);
export type ChangeOutcome = typeof ChangeOutcome.Type;

/** What a change does after a call: try the part again after a wait, go on to the next part, or stop. */
export const ChangeAfter = Schema.Union([
  Schema.TaggedStruct("Retry", { delayMillis: Schema.Int }),
  Schema.TaggedStruct("Next", {}),
  Schema.TaggedStruct("Stop", {}),
]);
export type ChangeAfter = typeof ChangeAfter.Type;

/** One call of a change, from the moment it was about to be made. */
export const ChangeCall = Schema.Struct({
  part: Schema.Int,
  attempt: Schema.Int,
  startedAt: Schema.DateTimeUtc,
  outcome: Schema.NullOr(ChangeOutcome),
  after: Schema.NullOr(ChangeAfter),
});
export type ChangeCall = typeof ChangeCall.Type;

/**
 * A change asked of a target live on its social account, and where it stands:
 * `pending` while its run changes the parts left, `done` once it is
 * through, `failed` when it gave up (`failureCode`), after which a member
 * may ask again, and the new change takes up the parts left. An edit holds
 * its text only while it is pending; once done, the text is the part's own
 * on the social account.
 */
export const Change = Schema.Struct({
  changeId: ChangeId,
  kind: ChangeKind,
  part: Schema.NullOr(Schema.Int),
  text: Schema.NullOr(Schema.String),
  commentsEnabled: Schema.optionalKey(Schema.Boolean),
  metadata: Schema.optionalKey(LiveMetadata),
  partsLeft: Schema.Array(PartToChange),
  calls: Schema.Array(ChangeCall),
  status: Schema.Literals(["pending", "done", "failed"]),
  failureCode: Schema.NullOr(Schema.String),
  alreadyGone: Schema.Boolean,
  requestedBy: Schema.NullOr(UserId),
});
export type Change = typeof Change.Type;

/**
 * Why a target cannot be changed now (the old server's reasons, those the
 * model can tell; a platform that deletes nothing, a social account that must be
 * reconnected, or a deletion window passed, end the change with the
 * platform's code instead):
 *
 * - `notPublished`: it is not live there.
 * - `alreadyRemoved`: Peal deleted it from the platform already.
 * - `noPlatformId`: Peal has no id for it, or for the part to edit.
 * - `changeInProgress`: another change of the target is pending.
 * - `boostRunning`: a boost that is not over shows the post.
 * - `approvalRequired`: the member's posts wait for an approval, and an
 *   edit would put words nobody reviewed out at once.
 */
export const ChangeRefusal = Schema.Literals([
  "notPublished",
  "alreadyRemoved",
  "noPlatformId",
  "changeInProgress",
  "boostRunning",
  "approvalRequired",
]);
export type ChangeRefusal = typeof ChangeRefusal.Type;

/** The codes a change fails with when Peal gives up, beside the platforms'. */
export const changeFailureCodes = {
  socialAccountUnavailable: "socialAccountUnavailable",
  rateLimited: "rateLimited",
  unavailable: "unavailable",
} as const;

/**
 * The code of a `PlatformUnavailable` for a call that may have reached the
 * platform: sent and timed out, or answered a 5xx.
 */
export const unansweredAfterSending = "unansweredAfterSending";

/** The code a platform answers an edit with when it may be the same text again. */
export const editRefusedOrSame = "editRefusedOrSame";

/** What follows a call, and how the change ends when it does. */
export type Decided =
  | { readonly _tag: "Removed"; readonly alreadyGone: boolean }
  | { readonly _tag: "Edited" }
  | { readonly _tag: "Pinned" }
  | { readonly _tag: "Unpinned" }
  | { readonly _tag: "CommentsUpdated"; readonly enabled: boolean }
  | { readonly _tag: "MetadataUpdated" }
  | { readonly _tag: "Retry"; readonly delay: Duration.Duration }
  | { readonly _tag: "Failed"; readonly code: string };

/** How many earlier calls for the part ended in each retried refusal, and how many may have reached the platform. */
export interface Earlier {
  readonly reached: number;
  readonly rateLimited: number;
  readonly unavailable: number;
}

/**
 * Decides what follows a call. Deleting is safe to repeat (a post found
 * gone is deleted), and so is editing (the same text again), so, unlike a
 * publish, a call that failed is tried again: after the delays the
 * publishing policy waits for an outage, and, while the platform asks to
 * wait, as long as it says within the policy's bounds. A refusal no retry
 * changes ends the change with its code: the platform's, or Peal's own
 * when the social account cannot be used. An edit refused as the same text, after
 * a try that may have reached the platform, is the edit applied.
 */
const decideRefusal = (
  outcome: Extract<ChangeOutcome, { readonly _tag: "Refused" }>,
  earlier: Earlier,
): Decided => {
  const code = outcome.code;
  return Match.value(outcome.refusal).pipe(
    Match.withReturnType<Decided>(),
    Match.when("BadRequest", () => {
      if (code === editRefusedOrSame && earlier.reached > 0) return { _tag: "Edited" };
      return {
        _tag: "Failed",
        code:
          code === "socialAccountDisconnected" || code === "socialAccountDisabled"
            ? changeFailureCodes.socialAccountUnavailable
            : (code ?? "badRequest"),
      };
    }),
    Match.when("TokenExpired", () => ({
      _tag: "Failed",
      code: changeFailureCodes.socialAccountUnavailable,
    })),
    Match.when("MediaRejected", () => ({
      _tag: "Failed",
      code: code ?? "mediaRejected",
    })),
    Match.when("PlatformUnavailable", () => {
      const delay = unavailableBackoff[earlier.unavailable];
      if (delay !== undefined) return { _tag: "Retry", delay };
      return {
        _tag: "Failed",
        code:
          code === null || code === unansweredAfterSending ? changeFailureCodes.unavailable : code,
      };
    }),
    Match.when("RateLimited", () => {
      if (earlier.rateLimited + 1 >= rateLimit.maxAttempts)
        return { _tag: "Failed", code: code ?? changeFailureCodes.rateLimited };
      const asked =
        outcome.retryAfterMillis === null
          ? rateLimit.fallbackDelay
          : Duration.millis(outcome.retryAfterMillis);
      return {
        _tag: "Retry",
        delay: Duration.clamp(asked, {
          minimum: rateLimit.minimumDelay,
          maximum: rateLimit.maximumDelay,
        }),
      };
    }),
    Match.exhaustive,
  );
};

export const decideChange = (outcome: ChangeOutcome, earlier: Earlier): Decided =>
  Match.value(outcome).pipe(
    Match.withReturnType<Decided>(),
    Match.tagsExhaustive({
      Removed: ({ alreadyGone }) => ({ _tag: "Removed", alreadyGone }),
      Edited: () => ({ _tag: "Edited" }),
      Pinned: () => ({ _tag: "Pinned" }),
      Unpinned: () => ({ _tag: "Unpinned" }),
      CommentsUpdated: ({ enabled }) => ({ _tag: "CommentsUpdated", enabled }),
      MetadataUpdated: () => ({ _tag: "MetadataUpdated" }),
      Refused: (refused) => decideRefusal(refused, earlier),
    }),
  );

/** Whether a change of the target is pending. */
export const isPending = (change: Change | undefined): boolean => change?.status === "pending";

/** Whether a call of the change was started and has not ended. */
export const hasChangeCallInFlight = (change: Change | undefined): boolean =>
  change !== undefined && change.calls.some((call) => call.outcome === null);
