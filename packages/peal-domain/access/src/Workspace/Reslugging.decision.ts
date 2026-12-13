import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { updateWorkspace } from "../Grants.ts";
import { ChangeSlug, SlugChanged } from "./ChangeSlug.command.ts";
import { SlugClaimed, SlugTaken } from "./CreateWorkspace.command.ts";
import type { Slug } from "./Slug.id.ts";
import { SlugClaim } from "./SlugClaim.aggregate.ts";
import { Workspace } from "./Workspace.aggregate.ts";

const one = <S extends { readonly _tag: string }>(state: S | ReadonlyArray<S>): S | undefined =>
  "_tag" in state ? (state as S) : undefined;

/** Move the workspace to another slug and claim it, together: a slug another workspace holds is refused. */
export class Reslugging extends Domain.Decision(ChangeSlug, {
  reads: { workspace: Workspace, claim: SlugClaim },
  keyOf: (cmd) => ({ workspace: cmd.workspaceId, claim: cmd.slug }),
  decide: Effect.fn(function* ({ workspace, claim }, cmd) {
    yield* memberWith(updateWorkspace, cmd.workspaceId);
    if (workspace.state._tag !== "Active") return yield* WorkspaceNotFound.make();
    if (claim.state._tag === "Held" && claim.state.workspaceId !== workspace.id)
      return yield* SlugTaken.make();

    if (workspace.state.slug === cmd.slug) return [];
    return [
      workspace.record(SlugChanged.make({ slug: cmd.slug })),
      ...(claim.state._tag === "Free"
        ? [claim.record(SlugClaimed.make({ workspaceId: workspace.id }))]
        : []),
    ];
  }),
  reply: (states) => {
    const workspace = one(states.workspace);
    return { slug: (workspace?._tag === "Active" ? workspace.slug : "") as Slug };
  },
}) {}
