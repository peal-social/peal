import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import type { Actor } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Session } from "peal-domain-shared/Session.middleware";
import type { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { personOnlyPermissions, roleTable } from "../Auth/Roles.ts";

/**
 * A `Session` that trusts the actor it is given: for an in-process call the
 * server makes as someone it has already judged (a session's call, a change
 * the person approved). Never served: no route reads a request with it.
 */
export const trusting =
  (actor: Actor): Session["Service"] =>
  (effect) =>
    Effect.provideService(effect, CurrentActor, actor);

/**
 * Who a person is now in a workspace, for their agent: a member with what
 * their role holds this moment, less what only a person in their own
 * session may use, under the `Agent` credential of the conversation; none
 * once they left the workspace. Read fresh on every call, never cached.
 *
 * Not checked here: a ban or a closed account, which Better Auth holds
 * (the `Authenticator` reads them; the access model does not). The
 * `Authenticator` could gain `asAgent(workspaceId, userId, conversationId)`
 * doing both: see the report.
 */
export const agentMember = Effect.fn("Peal.agentMember")(function* (
  workspaceId: WorkspaceId,
  userId: UserId,
  conversationId: string,
) {
  const access = yield* AccessInternalApi.Client;
  const standing = yield* access.Standing.get(workspaceId).pipe(Effect.orDie);

  const role = standing?.members[userId];
  if (role === undefined) return Option.none<Actor>();
  const actor: Actor = {
    _tag: "Member",
    userId,
    workspaceId,
    permissions: roleTable[role].filter((permission) => !personOnlyPermissions.has(permission)),
    via: { _tag: "Agent", conversationId },
  };
  return Option.some(actor);
});

/** The same person, as an approval recorded them, with what their role holds now; none once they left. */
export const memberNow = Effect.fn("Peal.memberNow")(function* (actor: Actor) {
  if (actor._tag !== "Member") return Option.none<Actor>();
  const access = yield* AccessInternalApi.Client;
  const standing = yield* access.Standing.get(actor.workspaceId).pipe(Effect.orDie);

  const role = standing?.members[actor.userId];
  if (role === undefined) return Option.none<Actor>();
  return Option.some<Actor>({ ...actor, permissions: [...roleTable[role]] });
});
