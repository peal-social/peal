import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { Belonging, belongingOf, belongingsOf, reader } from "./Belonging.ts";
import { Memberships } from "./Memberships.view.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * The caller's own workspaces, each with their role. A person reads all of
 * theirs; a credential that acts in one workspace reads that one only (see
 * `reader`). Nobody reads someone else's list.
 */
export class Workspaces extends Domain.Query(
  "Workspaces",
  {
    input: {},
    success: Schema.Struct({ workspaces: Schema.Array(Belonging) }),
    middleware: [Session],
    rejects: [NotSignedIn],
  },
  {
    description:
      "Lists the workspaces you are a member of, by name, each with its id, its slug, your role in it and whether it requires two-step verification. An API key, or an application bound to one workspace, lists that workspace alone.",
  },
) {}

export const WorkspacesLive = Workspaces.toLayer(
  Effect.gen(function* () {
    const memberships = yield* Memberships;
    const workspaces = yield* Workspace;

    return Effect.fn(function* () {
      const { userId, only } = yield* reader();
      if (Option.isSome(only)) {
        const one = yield* belongingOf(workspaces, only.value, userId);
        return { workspaces: Option.toArray(one) };
      }

      return { workspaces: yield* belongingsOf(memberships, workspaces, userId) };
    });
  }),
);
