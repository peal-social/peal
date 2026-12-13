import * as Effect from "effect/Effect";
import type { MemberActor } from "peal-domain-shared/Actor";
import type { Credential } from "peal-domain-shared/Credential";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { createPosts, schedulePosts } from "../Permissions.ts";
import type { Approvals } from "./ChooseApprovals.command.ts";

/** How whoever asks reached Peal: in person, or through an application. Stored. */
export type Asker = "person" | "application";

/** Whether a credential is an application's: an API key, an OAuth client, a partner's key. */
export const isApplication = (via: Credential | undefined): boolean =>
  via !== undefined && via._tag !== "Session";

/** Whether staff act as the member. */
export const isImpersonated = (via: Credential | undefined): boolean =>
  via?._tag === "Session" && via.impersonatedBy !== undefined;

/** Whether the post gets its time now, or waits for an approval. */
export type Admission = "admitted" | "held";

/**
 * Who may give a post its time, and whether it waits, by the workspace's
 * choice (`Approvals`):
 *
 * - A member who may schedule (`post:schedule`) schedules, unless the
 *   workspace holds every post, or holds applications' and they came
 *   through one.
 * - Where posts wait, a member who may write posts (`post:create`) asks:
 *   the post waits for an approval.
 * - A post whose subject an approval already covers waits for nothing.
 * - Staff acting as a member never ask: what they would hold is refused.
 */
export const admissionOf = Effect.fn(function* (
  approvals: Approvals,
  workspaceId: WorkspaceId,
  subject: string,
  approvedSubject: string | null,
) {
  const actor = yield* CurrentActor;
  if (actor._tag !== "Member" || actor.workspaceId !== workspaceId) {
    return yield* MissingPermission.make({ permission: schedulePosts });
  }
  const maySchedule = actor.permissions.includes(schedulePosts);
  const mayAsk = actor.permissions.includes(createPosts) || maySchedule;
  if (!mayAsk) return yield* MissingPermission.make({ permission: schedulePosts });
  const admission: Admission =
    approvedSubject === subject
      ? "admitted"
      : approvals === "never"
        ? "admitted"
        : approvals === "always"
          ? "held"
          : maySchedule && !isApplication(actor.via)
            ? "admitted"
            : "held";
  if (approvals === "never" && !maySchedule)
    return yield* MissingPermission.make({ permission: schedulePosts });
  if (admission === "held" && isImpersonated(actor.via)) {
    return yield* MissingPermission.make({ permission: schedulePosts });
  }

  return {
    admission,
    actor: actor satisfies MemberActor,
    asker: (isApplication(actor.via) ? "application" : "person") as Asker,
  };
});
