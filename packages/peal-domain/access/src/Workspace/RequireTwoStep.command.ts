import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The owner's own account lacks two-step verification: turn it on first. */
export class SecondFactorRequired extends Domain.Rejection(
  "SecondFactorRequired",
  {},
  {
    httpApiStatus: 403,
    description:
      "Turn two-step verification on for your own account before requiring it of every member.",
  },
) {}

/** The workspace now requires two-step verification of its members, or no longer does. */
export class TwoStepRequirementSet extends Domain.Event("TwoStepRequirementSet", {
  required: Schema.Boolean,
}) {}

/**
 * Require two-step verification of every member, or stop. An owner in
 * person (organization:secure), whose own account has it on to require it.
 * A member without it then acts in the workspace as no one, whatever they
 * sign in with; keys are never concerned.
 */
export class RequireTwoStep extends Domain.Command(
  "RequireTwoStep",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, required: Schema.Boolean },
    events: [TwoStepRequirementSet],
    rejects: [MissingPermission, PersonRequired, SecondFactorRequired],
    reply: { required: Schema.Boolean },
  },
  {
    description:
      "Requires two-step verification of every member of the workspace, or stops requiring it. Needs organization:secure, which owners alone hold, in their own session, never through a key or an application; to require it, the owner's own account must have it on. A member without it can then do nothing in the workspace until they turn it on; API keys are not concerned.",
  },
) {}
