import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { memberActing } from "../Acting.ts";
import { manageMessages } from "../Permissions.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/** The applications the workspace allowed to read and send its messages, as its owners and admins see them. */
export class Applications extends Domain.View(
  "Applications",
  {
    from: [Workspace],
    key: Workspace,
    middleware: [Session],
    rejects: [MissingPermission],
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
  {
    description:
      "The applications, by client id, the workspace allowed to read and send its direct messages. Needs messages:manage.",
  },
) {}

/** A member of the workspace with messages:manage. */
export const ApplicationsLive = Applications.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberActing(manageMessages, request.key.id);
    }),
  ),
);
