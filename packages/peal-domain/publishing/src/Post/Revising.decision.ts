import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { Settings } from "../Approval/Settings.aggregate.ts";
import { digestOf } from "../Duplicates/Digest.ts";
import { FingerprintKept } from "../Duplicates/FingerprintKept.event.ts";
import { clashOf, Fingerprints } from "../Duplicates/Fingerprints.aggregate.ts";
import { updatePosts } from "../Permissions.ts";
import { Queue } from "../Queue/Queue.aggregate.ts";
import { draftViolations, namedBy } from "../Rules/Check.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { DuplicateSocialAccount, repeats } from "./CreatePost.command.ts";
import { PostEdited } from "./EditPost.command.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { place, queueAsked, standingOf } from "./Placement.ts";
import { Post } from "./Post.aggregate.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import type { Written } from "./PostState.ts";
import { RevisePost } from "./RevisePost.command.ts";
import { DuplicatePost } from "./SendPost.command.ts";
import { type Destination, type Target, targetScheduleOf } from "./Target.ts";

/** Whether the post holds its files now: it has a time, or waits for an approval. */
const holdsFiles = (post: Written): boolean =>
  post.status._tag === "Scheduled" || post.status._tag === "PendingApproval";

/**
 * Change a post and give it its time, as one decision across the post, the
 * workspace's settings and the queue's slot: the change (`PostEdited`) and
 * the time (`PostScheduled`, or `ApprovalRequested`) commit together or not
 * at all. The new time takes a new revision, so the deadline armed for the
 * old one does nothing, and `Timing` arms the new one. The post is only
 * ever changed while no call can be in flight for it: a draft, or one that
 * waits for its time or an approval; `StartPublishing` and this decision
 * are both decided on the post, one at a time, so whichever comes second
 * finds the other's outcome. The files it held that it no longer shows are
 * named in `PostEdited.released`, for `Holding` to let go, and the social
 * accounts it no longer goes to in `leftSocialAccounts`, for `Release` to
 * drop its fingerprints there. As `Sending`, it reads each social
 * account's fingerprints and refuses a duplicate near the new time unless
 * `allowDuplicate`, keeping the post's own fingerprint in the same step.
 */
export class Revising extends Domain.Decision(RevisePost, {
  reads: { post: Post, settings: Settings, queue: Queue, fingerprints: Fingerprints },
  keyOf: (cmd) => ({
    post: cmd.postId,
    settings: cmd.workspaceId,
    queue: queueAsked(cmd.queueId),
    fingerprints: cmd.targets.map((target) => target.socialAccountId),
  }),
  decide: Effect.fn(function* ({ post, settings, queue, fingerprints }, cmd, { now }) {
    const s = post.state;
    if (s._tag !== "Created" || s.workspaceId !== cmd.workspaceId)
      return yield* PostNotFound.make({ postId: cmd.postId });
    yield* memberWith(updatePosts, s.workspaceId);
    if (
      s.status._tag !== "Draft" &&
      s.status._tag !== "Scheduled" &&
      s.status._tag !== "PendingApproval"
    ) {
      return yield* InvalidTransition.make({ status: s.status._tag, action: "revise" });
    }
    if (repeats(cmd.targets)) return yield* DuplicateSocialAccount.make();
    const draft = draftViolations(cmd.content, cmd.targets);
    if (draft.length > 0) return yield* ContentRejected.make({ violations: draft });
    const asked = queue[0];
    const placed = yield* place({
      postId: cmd.postId,
      workspaceId: cmd.workspaceId,
      content: cmd.content,
      targets: cmd.targets,
      when: cmd.when,
      queueId: cmd.queueId,
      approvals: settings.state.approvals,
      queue: asked?.state,
      revision: s.revision,
      requests: s.requests,
      approvedSubject: s.approvedSubject,
      status: s.status,
      now,
    });
    // As SendPost: the same content to one of its social accounts within the window of its new time is refused unless allowed.
    const digest = digestOf(cmd.content);
    const targetAt = (socialAccountId: string) => {
      const target = cmd.targets.find(
        (each: Destination) => each.socialAccountId === socialAccountId,
      );
      return target === undefined
        ? placed.schedule.at
        : targetScheduleOf(target, placed.schedule).at;
    };
    if (cmd.allowDuplicate !== true) {
      for (const socialAccount of fingerprints) {
        const clash = clashOf(socialAccount.state, cmd.postId, digest, targetAt(socialAccount.id));
        if (clash !== undefined)
          return yield* DuplicatePost.make({
            socialAccountId: socialAccount.id,
            postId: clash.postId,
          });
      }
    }
    const shown = new Set(namedBy(cmd.content, cmd.targets).assetIds);
    const released = holdsFiles(s)
      ? namedBy(s.content, s.targets).assetIds.filter((id) => !shown.has(id))
      : [];
    const kept = new Set<string>(cmd.targets.map((target: Destination) => target.socialAccountId));
    const left = holdsFiles(s)
      ? s.targets
          .map((target: Target) => target.socialAccountId)
          .filter((id: string) => !kept.has(id))
      : [];
    return [
      post.record(
        PostEdited.make({
          content: cmd.content,
          targets: cmd.targets,
          ...(released.length > 0 ? { released } : {}),
          ...(left.length > 0 ? { leftSocialAccounts: left } : {}),
          ...(cmd.shortenLinks === undefined ? {} : { shortenLinks: cmd.shortenLinks }),
        }),
      ),
      post.record(placed.postEvent),
      ...(asked !== undefined && placed.slotEvent !== undefined
        ? [asked.record(placed.slotEvent)]
        : []),
      // Kept in the same step, so a post sent at once reads it: two such posts cannot both pass.
      ...fingerprints.map((socialAccount: (typeof fingerprints)[number]) =>
        socialAccount.record(
          FingerprintKept.make({
            postId: cmd.postId,
            digest,
            at: targetAt(socialAccount.id),
          }),
        ),
      ),
    ];
  }),
  reply: ({ post }) => standingOf(post),
  transitions: {
    /** A post that gets its time again takes a revision no earlier deadline was armed for. */
    ARevisionNeverRepeats: ({ before, after }) =>
      before.post._tag !== "Created" ||
      after.post._tag !== "Created" ||
      after.post.revision > before.post.revision,
  },
}) {}
