import * as Effect from "effect/Effect";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { Reader } from "peal-domain-publishing/Feeds/Reader.external";
import { Likes } from "peal-domain-publishing/FollowUps/Likes.external";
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

/**
 * The publishing model's `Likes`: analytics is not hosted yet, so no post
 * has a count, and a follow-up waiting for likes waits until its window
 * closes. Replaced by analytics' internal Api once it is hosted.
 */
export const NoLikes = Likes.toLayer(
  Effect.succeed({ count: () => Effect.succeed({ _tag: "NotCounted" as const }) }),
);

/**
 * The publishing model's `Reader`, until the guarded HTTP reader is
 * ported: every read is refused (`refused`), and a feed stops after its
 * seven days of failing, as one whose host Peal refuses. Nothing leaves the
 * server. What the real one needs: the guarded public HTTP client (DNS
 * resolution checked against the server's own networks), a strict XML
 * parser for RSS and Atom, JSON Feed, the size, redirect and time bounds,
 * and spans off (the contract in `Reader.external.ts`).
 */
export const RefusingReader = Reader.toLayer(
  Effect.succeed({
    read: () =>
      Effect.succeed({
        _tag: "Failed" as const,
        failure: "refused" as const,
        retryAfterMillis: null,
      }),
  }),
);
