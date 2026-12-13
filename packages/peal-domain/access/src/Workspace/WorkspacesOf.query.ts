import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { Belonging, belongingsOf } from "./Belonging.ts";
import { Memberships } from "./Memberships.view.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * Every workspace a person is a member of, each with their role: what the
 * server's own jobs read for a person (the weekly digest). Internal: no
 * middleware, so only the in-process InternalApi serves it.
 */
export class WorkspacesOf extends Domain.Query(
  "WorkspacesOf",
  {
    input: { userId: UserId },
    success: Schema.Struct({ workspaces: Schema.Array(Belonging) }),
  },
  { description: "Every workspace a person is a member of, each with their role in it." },
) {}

export const WorkspacesOfLive = WorkspacesOf.toLayer(
  Effect.gen(function* () {
    const memberships = yield* Memberships;
    const workspaces = yield* Workspace;

    return Effect.fn(function* ({ userId }) {
      return { workspaces: yield* belongingsOf(memberships, workspaces, userId) };
    });
  }),
);
