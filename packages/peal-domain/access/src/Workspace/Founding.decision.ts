import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { isInPerson } from "peal-domain-shared/Credential";
import { signedIn } from "peal-domain-shared/Permission";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import {
  CreateWorkspace,
  IdClaimed,
  SlugClaimed,
  SlugTaken,
  WorkspaceCreated,
  WorkspaceExists,
} from "./CreateWorkspace.command.ts";
import { IdClaim } from "./IdClaim.aggregate.ts";
import type { Membership } from "./Membership.ts";
import { SlugClaim } from "./SlugClaim.aggregate.ts";
import { Workspace } from "./Workspace.aggregate.ts";

const one = <S extends { readonly _tag: string }>(state: S | ReadonlyArray<S>): S | undefined =>
  "_tag" in state ? (state as S) : undefined;

/**
 * Create a workspace and claim its slug and its id together: all are
 * recorded, or none, so two workspaces asking for one slug at once cannot
 * both get it, and an id a workspace ever had (`IdClaim`, kept through its
 * erasure) is never a new one's.
 */
export class Founding extends Domain.Decision(CreateWorkspace, {
  reads: { workspace: Workspace, claim: SlugClaim, id: IdClaim },
  keyOf: (cmd) => ({ workspace: cmd.workspaceId, claim: cmd.slug, id: cmd.workspaceId }),
  decide: Effect.fn(function* ({ workspace, claim, id }, cmd) {
    const { userId, via } = yield* signedIn();
    if (!isInPerson(via)) return yield* PersonRequired.make();
    if (workspace.state._tag !== "Absent" || id.state._tag !== "Free")
      return yield* WorkspaceExists.make();
    if (claim.state._tag !== "Free") return yield* SlugTaken.make();

    return [
      workspace.record(WorkspaceCreated.make({ owner: userId, name: cmd.name, slug: cmd.slug })),
      claim.record(SlugClaimed.make({ workspaceId: workspace.id })),
      id.record(IdClaimed.make()),
    ];
  }),
  reply: (states) => {
    const workspace = one(states.workspace);
    const members: Membership = workspace?._tag === "Active" ? workspace.members : {};
    return { members };
  },
}) {}
