import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readMembers } from "../Grants.ts";
import { emptyRoster, Roster, rosterEvolve } from "./Roster.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/** A workspace's members with their roles, and whether it requires two-step verification. */
export class Members extends Domain.View(
  "Members",
  {
    from: [Workspace],
    key: Workspace,
    middleware: [Session],
    rejects: [MissingPermission],
    state: Roster,
    initial: emptyRoster,
    evolve: rosterEvolve,
  },
  {
    description:
      "The workspace's members, each user id with their role, and whether the workspace requires two-step verification. Needs member:read, which every role holds.",
  },
) {}

/** A member of that workspace with member:read. */
export const MembersLive = Members.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readMembers, request.key.id);
    }),
  ),
);
