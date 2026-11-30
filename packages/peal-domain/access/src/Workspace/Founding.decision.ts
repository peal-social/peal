import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { isInPerson } from "peal-domain-shared/Credential";
import { signedIn } from "peal-domain-shared/Permission";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { CreateWorkspace, SlugClaimed, SlugTaken, WorkspaceCreated, WorkspaceExists } from "./CreateWorkspace.command.ts";
import type { Membership } from "./Membership.ts";
import { SlugClaim } from "./SlugClaim.aggregate.ts";
import { Workspace } from "./Workspace.aggregate.ts";

const one = <S extends { readonly _tag: string }>(state: S | ReadonlyArray<S>): S | undefined =>
  "_tag" in state ? (state as S) : undefined;

/**
 * Create a workspace and claim its slug together: both are recorded, or
 * neither, so two workspaces asking for one slug at once cannot both get it.
 */
export class Founding extends Domain.Decision(CreateWorkspace, {
  reads: { workspace: Workspace, claim: SlugClaim },
  keyOf: (cmd) => ({ workspace: cmd.workspaceId, claim: cmd.slug }),
  decide: Effect.fn(function* ({ workspace, claim }, cmd) {
    const { userId, via } = yield* signedIn();
    if (!isInPerson(via)) return yield* new PersonRequired();
    if (workspace.state._tag !== "Absent") return yield* new WorkspaceExists();
    if (claim.state._tag !== "Free") return yield* new SlugTaken();
    return [
      workspace.record(new WorkspaceCreated({ owner: userId, name: cmd.name, slug: cmd.slug })),
      claim.record(new SlugClaimed({ workspaceId: workspace.id })),
    ];
  }),
  reply: (states) => {
    const workspace = one(states.workspace);
    const members: Membership = workspace?._tag === "Active" ? workspace.members : {};
    return { members };
  },
}) {}
