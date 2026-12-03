import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** An owner or an admin allowed an application to read and send the workspace's messages. */
export class ApplicationAllowed extends Domain.Event("ApplicationAllowed", {
  clientId: Schema.String,
}) {}

/**
 * Allow an application (the command line, an MCP client: an OAuth client
 * id) to read the workspace's messages and send them, for the members who
 * use it. In person only (`messages:manage`). Allowed already, it records
 * nothing.
 */
export class AllowApplication extends Domain.Command(
  "AllowApplication",
  {
    middleware: [Session, Audited],
    input: {
      workspaceId: WorkspaceId,
      clientId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
    },
    events: [ApplicationAllowed],
    rejects: [MissingPermission, PersonRequired],
  },
  {
    description:
      "Allows an application, by its client id, to read and send the workspace's direct messages. In person only. Needs messages:manage.",
  },
) {}
