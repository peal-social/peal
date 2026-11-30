import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Membership } from "./Membership.ts";

/** A workspace with this id exists already. */
export class WorkspaceExists extends Domain.Rejection(
  "WorkspaceExists",
  {},
  { httpApiStatus: 409, description: "A workspace with this id exists already." },
) {}

/** A workspace was created; whoever created it owns it. */
export class WorkspaceCreated extends Domain.Event("WorkspaceCreated", { owner: UserId }) {}

/**
 * Create a workspace under the id the caller drew. Whoever creates it is
 * its first owner. Only a person in their own session creates one: never an
 * API key, an application or staff acting as someone.
 */
export class CreateWorkspace extends Domain.Command(
  "CreateWorkspace",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId },
    events: [WorkspaceCreated],
    rejects: [WorkspaceExists, NotSignedIn, PersonRequired],
    // Its members: the creator, as owner.
    reply: { members: Membership },
  },
  {
    description:
      "Creates a workspace under the id given, with the person who creates it as its only member and owner. Only a person signed in in their own session may.",
  },
) {}
