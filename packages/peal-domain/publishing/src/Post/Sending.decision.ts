import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Settings } from "../Approval/Settings.aggregate.ts";
import { digestOf } from "../Duplicates/Digest.ts";
import { FingerprintKept } from "../Duplicates/FingerprintKept.event.ts";
import { clashOf, Fingerprints } from "../Duplicates/Fingerprints.aggregate.ts";
import { Queue } from "../Queue/Queue.aggregate.ts";
import { DuplicateSocialAccount, PostCreated, PostExists, repeats } from "./CreatePost.command.ts";
import { place, queueAsked, standingOf } from "./Placement.ts";
import { Post } from "./Post.aggregate.ts";
import { DuplicatePost, SendPost } from "./SendPost.command.ts";

/**
 * Write a post and give it its time in one decision, across the post, the
 * workspace's settings, the queue's slot and each social account's fingerprints:
 * the old server's one transaction (idempotency key, slot, approval, month,
 * post, fingerprint), with the key as the command's id and the month
 * claimed of billing just before. A post whose content another post sends
 * to one of its social accounts within 23 hours is refused unless allowed, and
 * two such posts sent at once cannot both pass: they read the same
 * fingerprints.
 */
export class Sending extends Domain.Decision(SendPost, {
  reads: { post: Post, settings: Settings, queue: Queue, fingerprints: Fingerprints },
  keyOf: (cmd) => ({
    post: cmd.postId,
    settings: cmd.workspaceId,
    queue: queueAsked(cmd.queueId),
    fingerprints: cmd.targets.map((target) => target.socialAccountId),
  }),
  decide: Effect.fn(function* ({ post, settings, queue, fingerprints }, cmd, { now }) {
    if (post.state._tag !== "Absent") return yield* new PostExists({ postId: cmd.postId });
    if (repeats(cmd.targets)) return yield* new DuplicateSocialAccount();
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
      revision: 0,
      requests: 0,
      approvedSubject: null,
      status: { _tag: "Draft" },
      now,
    });
    const digest = digestOf(cmd.content);
    if (!cmd.allowDuplicate) {
      for (const socialAccount of fingerprints) {
        const clash = clashOf(socialAccount.state, cmd.postId, digest, placed.schedule.at);
        if (clash !== undefined) return yield* new DuplicatePost({ socialAccountId: socialAccount.id, postId: clash.postId });
      }
    }
    return [
      post.record(
        new PostCreated({
          workspaceId: cmd.workspaceId,
          authorId: placed.actor.userId,
          content: cmd.content,
          targets: cmd.targets,
        }),
      ),
      post.record(placed.postEvent),
      ...(asked !== undefined && placed.slotEvent !== undefined ? [asked.record(placed.slotEvent)] : []),
      ...fingerprints.map((socialAccount: (typeof fingerprints)[number]) =>
        socialAccount.record(new FingerprintKept({ postId: cmd.postId, digest, at: placed.schedule.at })),
      ),
    ];
  }),
  reply: ({ post }) => standingOf(post),
}) {}
