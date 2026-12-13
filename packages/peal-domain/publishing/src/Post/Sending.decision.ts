import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Settings } from "../Approval/Settings.aggregate.ts";
import { digestOf } from "../Duplicates/Digest.ts";
import { FingerprintKept } from "../Duplicates/FingerprintKept.event.ts";
import { clashOf, Fingerprints } from "../Duplicates/Fingerprints.aggregate.ts";
import { Queue } from "../Queue/Queue.aggregate.ts";
import { Saved } from "../Saved/Saved.aggregate.ts";
import { textsChanged } from "../Signature/Signing.ts";
import { DuplicateSocialAccount, PostCreated, PostExists, repeats } from "./CreatePost.command.ts";
import { shortensLinks, signedIfAsked } from "./Creating.decision.ts";
import { viaOf } from "./Origin.ts";
import { place, queueAsked, standingOf } from "./Placement.ts";
import { Post } from "./Post.aggregate.ts";
import { DuplicatePost, SendPost } from "./SendPost.command.ts";
import { type Destination, targetScheduleOf } from "./Target.ts";

/**
 * Write a post and give it its time in one decision, across the post, the
 * workspace's settings and saved things, the queue's slot and each social
 * account's fingerprints: the old server's one transaction (idempotency
 * key, slot, approval, month, post, fingerprint), with the key as the
 * command's id and the month claimed of billing just before. Asked for,
 * the default signatures are applied first, so the platforms' rules and
 * the duplicate check read the text that goes out. A post whose content
 * another post sends to one of its social accounts within 23 hours is
 * refused unless allowed, and two such posts sent at once cannot both
 * pass: they read the same fingerprints.
 */
export class Sending extends Domain.Decision(SendPost, {
  reads: { post: Post, settings: Settings, saved: Saved, queue: Queue, fingerprints: Fingerprints },
  keyOf: (cmd) => ({
    post: cmd.postId,
    settings: cmd.workspaceId,
    saved: cmd.workspaceId,
    queue: queueAsked(cmd.queueId),
    fingerprints: cmd.targets.map((target) => target.socialAccountId),
  }),
  decide: Effect.fn(function* ({ post, settings, saved, queue, fingerprints }, cmd, { now }) {
    if (post.state._tag !== "Absent") return yield* PostExists.make({ postId: cmd.postId });
    if (repeats(cmd.targets)) return yield* DuplicateSocialAccount.make();
    const content = yield* signedIfAsked(
      cmd.content,
      cmd.targets,
      saved.state,
      cmd.defaultSignatures,
    );
    const asked = queue[0];
    const placed = yield* place({
      postId: cmd.postId,
      workspaceId: cmd.workspaceId,
      content,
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
    const shortened = yield* shortensLinks(cmd.shortenLinks);
    const digest = digestOf(content);
    const targetAt = (socialAccountId: string) => {
      const target = cmd.targets.find(
        (each: Destination) => each.socialAccountId === socialAccountId,
      );
      return target === undefined
        ? placed.schedule.at
        : targetScheduleOf(target, placed.schedule).at;
    };
    if (!cmd.allowDuplicate) {
      for (const socialAccount of fingerprints) {
        const clash = clashOf(socialAccount.state, cmd.postId, digest, targetAt(socialAccount.id));
        if (clash !== undefined)
          return yield* DuplicatePost.make({
            socialAccountId: socialAccount.id,
            postId: clash.postId,
          });
      }
    }

    return [
      post.record(
        PostCreated.make({
          workspaceId: cmd.workspaceId,
          authorId: placed.actor.userId,
          content,
          targets: cmd.targets,
          ...viaOf(placed.actor.via),
          ...(shortened ? { shortenLinks: true } : {}),
          ...(textsChanged(cmd.content, content) ? { signed: true } : {}),
        }),
      ),
      post.record(placed.postEvent),
      ...(asked !== undefined && placed.slotEvent !== undefined
        ? [asked.record(placed.slotEvent)]
        : []),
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
}) {}
