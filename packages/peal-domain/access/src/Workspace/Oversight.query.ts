import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { Role } from "peal-domain-shared/Role";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { Slug } from "./Slug.id.ts";
import { SlugClaim } from "./SlugClaim.aggregate.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * A workspace as the server's staff see it when it asks for help: its
 * name, slug, each member's role, whether it requires two-step
 * verification, how many invitations wait, or that it was deleted. Never
 * an invitation's address.
 */
export const Overseen = Schema.Union([
  Schema.TaggedStruct("Active", {
    workspaceId: WorkspaceId,
    name: Schema.String,
    slug: Slug,
    members: Schema.Record(Schema.String, Role),
    twoStepRequired: Schema.Boolean,
    invitations: Schema.Int,
  }),
  Schema.TaggedStruct("Deleted", { workspaceId: WorkspaceId }),
]);
export type Overseen = typeof Overseen.Type;

/** Find a workspace by its id, or by a slug it holds or held. */
export class Oversight extends Domain.Query(
  "Oversight",
  {
    input: {
      workspaceId: Schema.optionalKey(WorkspaceId),
      slug: Schema.optionalKey(Slug),
    },
    success: Overseen,
    middleware: [Session],
    rejects: [StaffOnly, WorkspaceNotFound],
  },
  {
    description:
      "A workspace as the server's staff see it, found by its id or by a slug it holds or held: its name, slug, each member's role, whether it requires two-step verification and how many invitations wait, or that it was deleted. Never an invitation's address. Staff only.",
  },
) {}

export const OversightLive = Oversight.toLayer(
  Effect.gen(function* () {
    const workspaces = yield* Workspace;
    const claims = yield* SlugClaim;

    return Effect.fn(function* (input) {
      yield* staffOnly();
      const bySlug =
        input.slug === undefined
          ? Option.none<WorkspaceId>()
          : yield* Effect.map(claims.get(SlugClaim.ref(input.slug)), (claim) =>
              claim._tag === "Held" ? Option.some(claim.workspaceId) : Option.none<WorkspaceId>(),
            );
      const workspaceId = input.workspaceId ?? Option.getOrUndefined(bySlug);
      if (workspaceId === undefined) return yield* WorkspaceNotFound.make();
      const state = yield* workspaces.get(Workspace.ref(workspaceId));
      if (state._tag === "Absent") return yield* WorkspaceNotFound.make();

      if (state._tag === "Deleted") return { _tag: "Deleted" as const, workspaceId };
      return {
        _tag: "Active" as const,
        workspaceId,
        name: state.name,
        slug: state.slug,
        members: state.members,
        twoStepRequired: state.twoStepRequired,
        invitations: Object.keys(state.invitations).length,
      };
    });
  }),
);
