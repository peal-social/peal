import type { WorkspaceId } from "@peal/shared/Ids";
import type { ApiScope } from "@peal/shared/Roles";
import { roleHasCapability } from "@peal/shared/Roles";
import * as Effect from "effect/Effect";
import type { Actor, MemberActor } from "./Actor.ts";
import { CurrentActor } from "./CurrentActor.context.ts";
import { Forbidden, HumanSessionRequired } from "./Rejections.ts";

const hasScopeForCredential = (
  actor: MemberActor,
  requiredScope: ApiScope | undefined,
): boolean => {
  if (actor.via._tag === "Session") {
    return true;
  }

  return requiredScope !== undefined && actor.via.scopes.includes(requiredScope);
};

const requireMemberInWorkspace = (
  actor: Actor,
  workspaceId: WorkspaceId,
): Effect.Effect<MemberActor, Forbidden> =>
  actor._tag === "Member" && actor.workspaceId === workspaceId
    ? Effect.succeed(actor)
    : Effect.fail(new Forbidden({ reason: "Actor does not belong to this workspace." }));

/**
 * Requires either a `System` actor or a `Member` of `workspaceId` whose role holds
 * `capability` (and whose API/MCP token carries `requiredScope` when non-session).
 */
export const requireWorkspaceAccess = (
  workspaceId: WorkspaceId,
  capability: string,
  requiredScope?: ApiScope,
): Effect.Effect<Actor, Forbidden, CurrentActor> =>
  Effect.gen(function* () {
    const actor = yield* CurrentActor;

    if (actor._tag === "System") {
      return actor;
    }

    const member = yield* requireMemberInWorkspace(actor, workspaceId);

    if (!roleHasCapability(member.role, capability)) {
      return yield* new Forbidden({ reason: `Role "${member.role}" lacks "${capability}".` });
    }

    if (!hasScopeForCredential(member, requiredScope)) {
      return yield* new Forbidden({ reason: "Token lacks required API/MCP scope." });
    }

    return member;
  });

/**
 * Requires a signed-in **human** `owner` browser session in `workspaceId` (or `System`).
 * Rejects API keys and MCP OAuth tokens so destructive actions (workspace erasure,
 * billing cancel/card removal, ad spend cap changes, ad spend approvals) are human-only.
 */
export const requireHumanOwner = (
  workspaceId: WorkspaceId,
  action: string,
): Effect.Effect<Actor, Forbidden | HumanSessionRequired, CurrentActor> =>
  Effect.gen(function* () {
    const actor = yield* CurrentActor;

    if (actor._tag === "System") {
      return actor;
    }

    const member = yield* requireMemberInWorkspace(actor, workspaceId);

    if (member.via._tag !== "Session") {
      return yield* new HumanSessionRequired({ action });
    }

    if (member.role !== "owner") {
      return yield* new Forbidden({ reason: `Only a workspace owner may ${action}.` });
    }

    return member;
  });

/**
 * Requires an interactive signed-in **human** `owner` browser session in `workspaceId`
 * (rejects `System`, API keys, and MCP OAuth tokens) so paid ad spend approvals always
 * carry a real human owner `userId`.
 */
export const requireInteractiveHumanOwner = (
  workspaceId: WorkspaceId,
  action: string,
): Effect.Effect<MemberActor, Forbidden | HumanSessionRequired, CurrentActor> =>
  Effect.gen(function* () {
    const actor = yield* CurrentActor;
    const member = yield* requireMemberInWorkspace(actor, workspaceId);

    if (member.via._tag !== "Session") {
      return yield* new HumanSessionRequired({ action });
    }

    if (member.role !== "owner") {
      return yield* new Forbidden({ reason: `Only a workspace owner may ${action}.` });
    }

    return member;
  });

export type SignedInActor = Extract<Actor, { readonly _tag: "Member" | "Person" | "System" }>;
export type SystemActor = Extract<Actor, { readonly _tag: "System" }>;

/** Requires an internal `System` actor (workers, verified webhooks, internal policies). */
export const requireSystem = (
  action: string,
): Effect.Effect<SystemActor, Forbidden, CurrentActor> =>
  Effect.gen(function* () {
    const actor = yield* CurrentActor;

    if (actor._tag === "System") {
      return actor;
    }

    return yield* new Forbidden({ reason: `Only system workers may ${action}.` });
  });

/** Requires a human browser session (`Session`) with a workspace capability (or `System`). */
export const requireHumanWorkspaceAccess = (
  workspaceId: WorkspaceId,
  { action, capability }: { readonly action: string; readonly capability: string },
): Effect.Effect<Actor, Forbidden | HumanSessionRequired, CurrentActor> =>
  Effect.gen(function* () {
    const actor = yield* CurrentActor;

    if (actor._tag === "System") {
      return actor;
    }

    const member = yield* requireMemberInWorkspace(actor, workspaceId);

    if (member.via._tag !== "Session") {
      return yield* new HumanSessionRequired({ action });
    }

    if (!roleHasCapability(member.role, capability)) {
      return yield* new Forbidden({ reason: `Role "${member.role}" lacks "${capability}".` });
    }

    return member;
  });

/** Requires a signed-in human (`Person` or `Member` via `Session`) to create a workspace. */
export const requireSignedInHuman = (
  action: string,
): Effect.Effect<SignedInActor, Forbidden | HumanSessionRequired, CurrentActor> =>
  Effect.gen(function* () {
    const actor = yield* CurrentActor;

    if (actor._tag === "System") {
      return actor;
    }

    if (actor._tag === "Person") {
      return actor;
    }

    if (actor._tag === "Member") {
      if (actor.via._tag !== "Session") {
        return yield* new HumanSessionRequired({ action });
      }

      return actor;
    }

    return yield* new Forbidden({ reason: `Signed-in human required to ${action}.` });
  });
