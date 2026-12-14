import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { isApplication, isImpersonated } from "../Approval/Admission.ts";
import { Settings } from "../Approval/Settings.aggregate.ts";
import { publishPosts, schedulePosts } from "../Permissions.ts";
import { standingOf } from "../Post/Placement.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { editedContent } from "../Post/PostState.ts";
import { TargetNotFound } from "../Post/RetryTarget.command.ts";
import type { Target } from "../Post/Target.ts";
import { violationsOf } from "../Rules/Check.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { Known } from "../Rules/Known.context.ts";
import { partToEdit, refusalOf, requested } from "./Changing.ts";
import { EditTarget } from "./EditTarget.command.ts";
import { NotChangeable } from "./UnpublishTarget.command.ts";

/**
 * Replace the text of one live part on one social account, as one decision across
 * the post and the workspace's settings: a member whose posts wait for an
 * approval may not put words nobody reviewed out at once; the text is held
 * to what the platform takes for that part, as scheduling holds it; and
 * the target must be live there with nothing else under way.
 */
export class Editing extends Domain.Decision(EditTarget, {
  reads: { post: Post, settings: Settings },
  keyOf: (cmd) => ({ post: cmd.postId, settings: cmd.workspaceId }),
  decide: Effect.fn(function* ({ post, settings }, cmd) {
    const s = post.state;
    if (s._tag !== "Created" || s.workspaceId !== cmd.workspaceId)
      return yield* PostNotFound.make({ postId: cmd.postId });
    const actor = yield* memberWith(publishPosts, s.workspaceId);
    if (isImpersonated(actor.via))
      return yield* MissingPermission.make({ permission: publishPosts });
    const target = s.targets.find((each: Target) => each.targetId === cmd.targetId);
    if (target === undefined) return yield* TargetNotFound.make({ targetId: cmd.targetId });
    const refusal = refusalOf(s, target);
    if (refusal !== undefined) return yield* NotChangeable.make({ reason: refusal });
    const approvals = settings.state.approvals;
    const held =
      approvals === "always" ||
      (target.options?.platform === "youtube" && isApplication(actor.via)) ||
      (approvals === "contributorsAndApplications" &&
        (!actor.permissions.includes(schedulePosts) || isApplication(actor.via)));
    if (held) return yield* NotChangeable.make({ reason: "approvalRequired" });
    const part = partToEdit(target, cmd.part);
    if (part === undefined) return yield* NotChangeable.make({ reason: "noPlatformId" });
    const known = yield* Known;
    const violations = violationsOf(
      editedContent(s.content, target.socialAccountId, cmd.part, cmd.text),
      [target],
      known,
    ).filter(
      (violation) =>
        ("part" in violation ? violation.part : 0) === cmd.part && "platform" in violation,
    );
    if (violations.length > 0) return yield* ContentRejected.make({ violations });

    return [
      post.record(
        requested(target, { kind: "edit", part: cmd.part, text: cmd.text }, [part], actor.userId),
      ),
    ];
  }),
  reply: ({ post }) => standingOf(post),
}) {}
