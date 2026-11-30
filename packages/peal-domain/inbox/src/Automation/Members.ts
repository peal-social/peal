import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * Who may still answer comments in a workspace, as the access model knows
 * it: an automation answers as whoever started it, and ends (`starterGone`)
 * once that person may no longer (left, removed, or their role lost
 * `inbox:reply`). The server implements it with the access model's Api,
 * read fresh each time.
 */
export class Members extends Context.Service<
  Members,
  { readonly mayReply: (workspaceId: WorkspaceId, userId: UserId) => Effect.Effect<boolean> }
>()("Peal/Inbox/Members") {}

/** Members in memory: everyone may reply but the people `gone` names, as `<workspaceId>/<userId>`. */
export const memoryMembers = (gone: ReadonlySet<string> = new Set()) =>
  Layer.succeed(Members, {
    mayReply: (workspaceId, userId) => Effect.succeed(!gone.has(`${workspaceId}/${userId}`)),
  });
