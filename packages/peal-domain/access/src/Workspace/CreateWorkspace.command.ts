import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Membership } from "./Membership.ts";
import { Slug, WorkspaceName } from "./Slug.id.ts";

/** A workspace with this id exists already, or did once: an id is never a second workspace's. */
export class WorkspaceExists extends Domain.Rejection(
  "WorkspaceExists",
  {},
  {
    httpApiStatus: 409,
    description: "A workspace with this id exists already, or did once. Choose another id.",
  },
) {}

/** Another workspace holds this slug. */
export class SlugTaken extends Domain.Rejection(
  "SlugTaken",
  {},
  { httpApiStatus: 409, description: "Another workspace has this slug. Choose another." },
) {}

/** A workspace was created, under a name and a slug; whoever created it owns it. */
export class WorkspaceCreated extends Domain.Event("WorkspaceCreated", {
  owner: UserId,
  name: WorkspaceName,
  slug: Slug,
}) {}

/** The slug now belongs to a workspace. */
export class SlugClaimed extends Domain.Event("SlugClaimed", { workspaceId: WorkspaceId }) {}

/** A workspace took this id: no other ever takes it, even once the first is erased. */
export class IdClaimed extends Domain.Event("IdClaimed", {}) {}

/**
 * Create a workspace under the id the caller drew, with its name and its
 * slug. An id a workspace ever had, erased since or not, is refused. Whoever creates it is its first owner. Only a person in their own
 * session creates one: never an API key, an application or staff acting as
 * someone. `Founding` decides it across the workspace and its slug.
 */
export class CreateWorkspace extends Domain.Command(
  "CreateWorkspace",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, name: WorkspaceName, slug: Slug },
    events: [WorkspaceCreated, SlugClaimed, IdClaimed],
    rejects: [WorkspaceExists, SlugTaken, NotSignedIn, PersonRequired],
    // Its members: the creator, as owner.
    reply: { members: Membership },
  },
  {
    description:
      "Creates a workspace under the id given (never one a workspace had before, even erased), with its name and a slug no other workspace has, and the person who creates it as its only member and owner. Only a person signed in in their own session may.",
  },
) {}
