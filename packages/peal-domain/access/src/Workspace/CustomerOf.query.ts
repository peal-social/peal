import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * The partner a workspace was made for (`AddCustomer`), or null, as the
 * server's billing reads it to bill a customer's workspace with its
 * partner, whichever counts for it first. Read from the workspace itself,
 * never a view: a workspace used the moment it is made already answers
 * its partner. Internal: no middleware, so only the in-process InternalApi
 * serves it.
 */
export class CustomerOf extends Domain.Query(
  "CustomerOf",
  { input: { workspaceId: WorkspaceId }, success: Schema.NullOr(WorkspaceId) },
  { description: "The partner a workspace was made for, or none." },
) {}

export const CustomerOfLive = CustomerOf.toLayer(
  Effect.gen(function* () {
    const workspaces = yield* Workspace;

    return Effect.fn(function* ({ workspaceId }) {
      const state = yield* workspaces.get(Workspace.ref(workspaceId));

      return state._tag === "Active" ? (state.partnerId ?? null) : null;
    });
  }),
);
