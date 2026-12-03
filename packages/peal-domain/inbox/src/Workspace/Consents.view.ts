import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * The applications a workspace allowed to read and send its messages: what
 * the server's middlewares read into the facts a message's decision checks.
 * Internal: no middleware, served in process only.
 */
export class Consents extends Domain.View(
  "Consents",
  {
    from: [Workspace],
    key: Workspace,
    state: Schema.Struct({ applications: Schema.Array(Schema.String) }),
    initial: { applications: [] },
    evolve: {
      ApplicationAllowed: (s, e) => ({ applications: [...s.applications, e.clientId] }),
      ApplicationDisallowed: (s, e) => ({
        applications: s.applications.filter((id) => id !== e.clientId),
      }),
      WorkspaceErased: () => ({ applications: [] }),
    },
  },
  { description: "The applications a workspace allowed to its messages, in process only." },
) {}
