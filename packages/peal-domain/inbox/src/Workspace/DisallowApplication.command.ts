import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The application may no longer read or send the workspace's messages. */
export class ApplicationDisallowed extends Domain.Event("ApplicationDisallowed", {
  clientId: Schema.String,
}) {}

/** Take back an application's consent. In person only (`messages:manage`). One never allowed records nothing. */
export class DisallowApplication extends Domain.Command(
  "DisallowApplication",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, clientId: Schema.String },
    events: [ApplicationDisallowed],
    rejects: [MissingPermission, PersonRequired],
  },
  {
    description:
      "Takes back an application's consent to read and send the workspace's direct messages. In person only. Needs messages:manage.",
  },
) {}
