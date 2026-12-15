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

    if (actor._tag !== "Member" || actor.workspaceId !== workspaceId) {
      return yield* new Forbidden({ reason: "Actor does not belong to this workspace." });
    }

    if (!roleHasCapability(actor.role, capability)) {
      return yield* new Forbidden({ reason: `Role "${actor.role}" lacks "${capability}".` });
    }

    if (!hasScopeForCredential(actor, requiredScope)) {
      return yield* new Forbidden({ reason: "Token lacks required API/MCP scope." });
    }

    return actor;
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

    if (actor._tag !== "Member" || actor.workspaceId !== workspaceId) {
      return yield* new Forbidden({ reason: "Actor does not belong to this workspace." });
    }

    if (actor.via._tag !== "Session") {
      return yield* new HumanSessionRequired({ action });
    }

    if (actor.role !== "owner") {
      return yield* new Forbidden({ reason: `Only a workspace owner may ${action}.` });
    }

    return actor;
  });

export type SignedInActor = Extract<Actor, { readonly _tag: "Member" | "Person" | "System" }>;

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
