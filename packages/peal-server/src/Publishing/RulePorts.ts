import * as Effect from "effect/Effect";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { Members } from "peal-domain-publishing/Post/Members.external";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { roleTable } from "../Auth/Roles.ts";

/**
 * The publishing model's `Members`, over the access model's `Standing`:
 * what a member's role gives them across every model now, from the
 * server's role table, or `Gone` once they left the workspace. Read fresh
 * each time, never cached.
 *
 * Not checked here: a ban, or an account closed, which Better Auth holds;
 * a banned member keeps their role in the workspace until removed.
 */
export const MembersLive = Members.toLayer(
  Effect.gen(function* () {
    const access = yield* AccessInternalApi.Client;
    return {
      now: ({ workspaceId, userId }) =>
        access.Standing.get(WorkspaceId.make(workspaceId), { atLeast: [] }).pipe(
          Effect.orDie,
          Effect.map((standing) => {
            const role = standing?.members[userId];
            return role === undefined
              ? { _tag: "Gone" as const }
              : { _tag: "Member" as const, permissions: [...roleTable[role]] };
          }),
        ),
    };
  }),
);
