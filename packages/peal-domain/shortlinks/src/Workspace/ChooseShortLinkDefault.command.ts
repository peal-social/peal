import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";

/** The workspace chose whether its new posts ask for short links unless they say. */
export class ShortLinkDefaultChosen extends Domain.Event("ShortLinkDefaultChosen", {
  byDefault: Schema.Boolean,
}) {}

/** Choose whether a workspace's new posts ask for short links unless they say otherwise. */
export class ChooseShortLinkDefault extends Domain.Command(
  "ChooseShortLinkDefault",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, byDefault: Schema.Boolean },
    events: [ShortLinkDefaultChosen],
    rejects: [MissingPermission],
    // The default now in force.
    reply: { byDefault: Schema.Boolean },
  },
  {
    description:
      "Sets whether the workspace's new posts ask for short links unless they say otherwise. A post takes the default when it is made, so a change reaches only posts made after it. Needs organization:update, which owners and admins hold.",
  },
) {}
