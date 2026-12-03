import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  IdClaimed,
  SlugClaimed,
  SlugTaken,
  WorkspaceExists,
} from "../Workspace/CreateWorkspace.command.ts";
import { Slug, WorkspaceName } from "../Workspace/Slug.id.ts";
import { ExternalId } from "./Details.ts";
import { PartnerNotFound } from "./PartnerNotFound.rejection.ts";

/** Another workspace of the partner has this external id: it is answered, so a creation sent twice finds the first. */
export class ExternalIdTaken extends Domain.Rejection(
  "ExternalIdTaken",
  { workspaceId: WorkspaceId },
  {
    httpApiStatus: 409,
    description: "Another workspace of the partner has this external id; `workspaceId` names it.",
  },
) {}

/** The partner owns one more workspace, for one of its customers, under its own id for it. */
export class CustomerAdded extends Domain.Event("CustomerAdded", {
  workspaceId: WorkspaceId,
  externalId: Schema.NullOr(ExternalId),
  name: WorkspaceName,
}) {}

/**
 * A workspace was made for a partner's customer: it has no member, and
 * only the partner's keys act in it.
 */
export class CustomerWorkspaceCreated extends Domain.Event("CustomerWorkspaceCreated", {
  partnerId: WorkspaceId,
  name: WorkspaceName,
  slug: Slug,
}) {}

/**
 * Make a workspace for one of a partner's customers, owned by the partner
 * (`partnerId`, its home workspace), with no member, under the partner's
 * own id for it (`externalId`, one per workspace of the partner). The
 * server sends it once a partner key with `workspaces:write` asked:
 * internal, so it is never served to a member. `Onboarding` decides it
 * across the partner, the new workspace and its slug.
 */
export class AddCustomer extends Domain.Command(
  "AddCustomer",
  {
    input: {
      partnerId: WorkspaceId,
      workspaceId: WorkspaceId,
      name: WorkspaceName,
      slug: Slug,
      externalId: Schema.NullOr(ExternalId),
    },
    events: [CustomerAdded, CustomerWorkspaceCreated, SlugClaimed, IdClaimed],
    rejects: [PartnerNotFound, ExternalIdTaken, WorkspaceExists, SlugTaken],
  },
  {
    description:
      "Makes a workspace with no member for one of a partner's customers, owned by the partner, under the partner's own id for it.",
  },
) {}
