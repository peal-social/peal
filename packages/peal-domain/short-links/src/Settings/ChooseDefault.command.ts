import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The workspace chose whether its new posts ask for short links unless they say. */
export class DefaultChosen extends Domain.Event("DefaultChosen", {
  byDefault: Schema.Boolean,
}) {}

/** Choose whether a workspace's new posts ask for short links unless they say otherwise. */
export class ChooseDefault extends Domain.Command(
  "ChooseDefault",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, byDefault: Schema.Boolean },
    events: [DefaultChosen],
    rejects: [MissingPermission],
    // The default now in force.
    reply: { byDefault: Schema.Boolean },
  },
  {
    description:
      "Sets whether the workspace's new posts ask for short links unless they say otherwise. A post takes the default when it is made, so a change reaches only posts made after it. Needs organization:update, which owners and admins hold.",
  },
) {}
