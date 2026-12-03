import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Role } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { Workspace } from "./Workspace.aggregate.ts";

const without = <A>(record: Readonly<Record<string, A>>, key: string): Record<string, A> =>
  Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));

/**
 * One person's workspaces, each with their role, by workspace id: what the
 * `Workspaces` and `WorkspacesOf` queries start from. Each event that adds,
 * moves or removes a member names that one person, so it is routed to them.
 * Served by no Api: the queries read it, then the workspaces themselves,
 * so a list never shows a workspace the person has just left.
 */
export class Memberships extends Domain.View(
  "Memberships",
  {
    from: [Workspace],
    key: UserId,
    keyOf: {
      WorkspaceCreated: ({ event }) => event.owner,
      MemberAdded: ({ event }) => event.userId,
      RoleChanged: ({ event }) => event.userId,
      MemberRemoved: ({ event }) => event.userId,
      InvitationAccepted: ({ event }) => event.userId,
    },
    state: Schema.Struct({ workspaces: Schema.Record(Schema.String, Role) }),
    initial: { workspaces: {} },
    evolve: {
      WorkspaceCreated: (v, _, { source }) => ({
        workspaces: { ...v.workspaces, [source.id]: "owner" as const },
      }),
      MemberAdded: (v, e, { source }) => ({ workspaces: { ...v.workspaces, [source.id]: e.role } }),
      RoleChanged: (v, e, { source }) => ({ workspaces: { ...v.workspaces, [source.id]: e.role } }),
      MemberRemoved: (v, _, { source }) => ({ workspaces: without(v.workspaces, source.id) }),
      InvitationAccepted: (v, e, { source }) => ({
        workspaces: { ...v.workspaces, [source.id]: e.role },
      }),
    },
  },
  { description: "One person's workspaces, each with their role." },
) {}
