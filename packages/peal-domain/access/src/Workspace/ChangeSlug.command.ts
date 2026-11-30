import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { SlugClaimed, SlugTaken } from "./CreateWorkspace.command.ts";
import { Slug } from "./Slug.id.ts";

/** The workspace's pages now go by another slug. */
export class SlugChanged extends Domain.Event("SlugChanged", { slug: Slug }) {}

/**
 * Give the workspace another slug, one no other workspace holds. Needs
 * organization:update. The slug it had stays its own, so its old addresses
 * never lead elsewhere, and it may take it back. `Reslugging` decides it
 * across the workspace and the new slug.
 */
export class ChangeSlug extends Domain.Command(
  "ChangeSlug",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, slug: Slug },
    events: [SlugChanged, SlugClaimed],
    rejects: [MissingPermission, WorkspaceNotFound, SlugTaken],
    reply: { slug: Slug },
  },
  {
    description:
      "Gives the workspace another slug, the name its pages take in the web app's addresses. No other workspace may have it. Needs organization:update, which owners and admins hold. The former slug stays the workspace's own.",
  },
) {}
