import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import type { Credential } from "peal-domain-shared/Credential";
import { requiresHumanConsent } from "peal-domain-shared/PlatformConsent";
import type { UserId } from "peal-domain-shared/User.id";
import { isApplication } from "../Approval/Admission.ts";
import type { Written } from "../Post/PostState.ts";
import type { Target } from "../Post/Target.ts";
import {
  type ChangeAfter,
  type ChangeKind,
  type ChangeOutcome,
  type ChangeRefusal,
  changeIdOf,
  decideChange,
  isPending,
  type LiveMetadata,
  type PartToChange,
  unansweredAfterSending,
} from "./Change.ts";
import {
  ChangeCallEnded,
  ChangeFailed,
  TargetCommentsUpdated,
  TargetEdited,
  TargetMetadataUpdated,
  TargetPinned,
  TargetRemoved,
  TargetUnpinned,
} from "./EndChangeCall.command.ts";
import { HoldReleased } from "./ReleaseHold.command.ts";
import { ChangeCallStarted } from "./StartChangeCall.command.ts";
import { EditUnderWay, HoldTaken, RemovalUnderWay } from "./TakeHold.command.ts";
import { ChangeRequested } from "./UnpublishTarget.command.ts";

// The rules of changing a post once it is live, which the `Post` aggregate
// and the `Editing` decision apply.

/**
 * Why the target cannot be changed now, if it cannot: not live there,
 * deleted already, another change under way, a boost shows the post, or
 * an application asked to change a platform that requires human consent.
 */
export const refusalOf = (
  post: Written,
  target: Target,
  via?: Credential,
): ChangeRefusal | undefined => {
  if (target.status._tag !== "Published") return "notPublished";
  if (target.removedAt !== undefined) return "alreadyRemoved";
  if (isPending(target.change)) return "changeInProgress";
  if ((post.holds ?? []).length > 0) return "boostRunning";
  if (isApplication(via) && requiresHumanConsent(target.options?.platform)) {
    return "approvalRequired";
  }
  return undefined;
};

/**
 * The parts to delete, the last first: those a failed removal left, or
 * every live part. None when one of them has no platform id (a post a
 * member confirmed by hand).
 */
export const partsToRemove = (target: Target): ReadonlyArray<PartToChange> | undefined => {
  const change = target.change;
  if (change !== undefined && change.kind === "unpublish" && change.status === "failed")
    return change.partsLeft;
  const live = target.liveParts.toSorted((a, b) => b.index - a.index);
  if (live.length === 0 || live.some((part) => part.platformPostId === null)) return undefined;
  return live.map((part) => ({ index: part.index, platformPostId: part.platformPostId ?? "" }));
};

/** The live part an edit replaces the text of, if Peal has its id. */
export const partToEdit = (target: Target, part: number): PartToChange | undefined => {
  const live = target.liveParts.find((each) => each.index === part);
  return live === undefined || live.platformPostId === null
    ? undefined
    : { index: part, platformPostId: live.platformPostId };
};

/** The change asked of a target, under the next id of its changes. */
export const requested = (
  target: Target,
  ask: {
    readonly kind: ChangeKind;
    readonly part: number | null;
    readonly text: string | null;
    readonly commentsEnabled?: boolean;
    readonly metadata?: LiveMetadata;
  },
  parts: ReadonlyArray<PartToChange>,
  requestedBy: UserId | null,
) =>
  ChangeRequested.make({
    targetId: target.targetId,
    changeId: changeIdOf(target.targetId, (target.changes ?? 0) + 1),
    kind: ask.kind,
    part: ask.part,
    text: ask.text,
    ...(ask.commentsEnabled === undefined ? {} : { commentsEnabled: ask.commentsEnabled }),
    ...(ask.metadata === undefined ? {} : { metadata: ask.metadata }),
    parts,
    requestedBy,
  });

/** What `StartChangeCall` records: the call, unless the change is no longer pending, or one of its calls is in flight. */
export const startCall = (
  target: Target | undefined,
  cmd: { readonly changeId: string; readonly part: number; readonly attempt: number },
): ReadonlyArray<ChangeCallStarted> => {
  const change = target?.change;
  if (
    target === undefined ||
    change === undefined ||
    change.changeId !== cmd.changeId ||
    change.status !== "pending"
  )
    return [];
  if (!change.partsLeft.some((part) => part.index === cmd.part)) return [];
  if (
    change.calls.some(
      (call) => call.outcome === null || (call.part === cmd.part && call.attempt === cmd.attempt),
    )
  )
    return [];
  return [
    ChangeCallStarted.make({
      targetId: target.targetId,
      changeId: change.changeId,
      part: cmd.part,
      attempt: cmd.attempt,
    }),
  ];
};

/**
 * What `EndChangeCall` records: the call's end and what follows, then, when
 * the change is through, the target removed or edited, or the change
 * failed with its code.
 */
export const endCall = (
  target: Target | undefined,
  cmd: {
    readonly changeId: string;
    readonly part: number;
    readonly attempt: number;
    readonly outcome: ChangeOutcome;
  },
) => {
  const change = target?.change;
  if (
    target === undefined ||
    change === undefined ||
    change.changeId !== cmd.changeId ||
    change.status !== "pending"
  )
    return [];
  const call = change.calls.find((each) => each.part === cmd.part && each.attempt === cmd.attempt);
  if (call === undefined || call.outcome !== null) return [];
  const earlier = change.calls.filter(
    (each) => each.part === cmd.part && each.attempt !== cmd.attempt,
  );
  const refused = (refusal: string) =>
    earlier.filter((each) => each.outcome?._tag === "Refused" && each.outcome.refusal === refusal);
  const decided = decideChange(cmd.outcome, {
    reached: refused("PlatformUnavailable").filter(
      (each) => each.outcome?._tag === "Refused" && each.outcome.code === unansweredAfterSending,
    ).length,
    unavailable: refused("PlatformUnavailable").length,
    rateLimited: refused("RateLimited").length,
  });
  const ended = (after: ChangeAfter) =>
    ChangeCallEnded.make({
      targetId: target.targetId,
      changeId: change.changeId,
      part: cmd.part,
      attempt: cmd.attempt,
      outcome: cmd.outcome,
      after,
    });
  return Match.valueTags(decided, {
    Removed: (removed) => {
      const left = change.partsLeft.filter((part) => part.index !== cmd.part);
      if (left.length > 0) return [ended({ _tag: "Next" })];
      return [
        ended({ _tag: "Stop" }),
        TargetRemoved.make({
          targetId: target.targetId,
          changeId: change.changeId,
          alreadyGone: change.alreadyGone || removed.alreadyGone,
        }),
      ];
    },
    Edited: () => [
      ended({ _tag: "Stop" }),
      TargetEdited.make({
        targetId: target.targetId,
        changeId: change.changeId,
        part: cmd.part,
        text: change.text ?? "",
      }),
    ],
    Pinned: () => [
      ended({ _tag: "Stop" }),
      TargetPinned.make({ targetId: target.targetId, changeId: change.changeId }),
    ],
    Unpinned: () => [
      ended({ _tag: "Stop" }),
      TargetUnpinned.make({ targetId: target.targetId, changeId: change.changeId }),
    ],
    CommentsUpdated: (updated) => [
      ended({ _tag: "Stop" }),
      TargetCommentsUpdated.make({
        targetId: target.targetId,
        changeId: change.changeId,
        enabled: updated.enabled,
      }),
    ],
    MetadataUpdated: () => [
      ended({ _tag: "Stop" }),
      TargetMetadataUpdated.make({ targetId: target.targetId, changeId: change.changeId }),
    ],
    Retry: (retry) => [ended({ _tag: "Retry", delayMillis: Duration.toMillis(retry.delay) })],
    Failed: (failed) => [
      ended({ _tag: "Stop" }),
      ChangeFailed.make({
        targetId: target.targetId,
        changeId: change.changeId,
        code: failed.code,
      }),
    ],
  });
};

/**
 * Taking a hold: none while the post is being deleted from a platform, or
 * edited there. A change's calls never look at holds (`startCall`): a
 * change is refused while the post is held (`refusalOf`), and a hold while
 * a change is pending, so none goes out under a hold. One the post has
 * already does nothing.
 */
export const takeHold = Effect.fn(function* (post: Written, holdId: string) {
  const pending = post.targets.flatMap((target) =>
    target.change?.status === "pending" ? [target.change.kind] : [],
  );
  if (pending.includes("unpublish")) return yield* RemovalUnderWay.make();
  if (pending.includes("edit")) return yield* EditUnderWay.make();

  return (post.holds ?? []).includes(holdId) ? [] : [HoldTaken.make({ holdId })];
});

/** Letting a hold go: one the post does not have does nothing. */
export const releaseHold = (post: Written, holdId: string) =>
  (post.holds ?? []).includes(holdId) ? [HoldReleased.make({ holdId })] : [];
