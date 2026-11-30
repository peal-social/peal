import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * Which of a workspace's posts wait for an approval before they get their
 * time. Stored: add a name, never rename or remove one.
 *
 * - `never`: none. Whoever may schedule does.
 * - `contributorsAndApplications`: those asked for by a member who may not
 *   schedule, or through an application (an API key, an OAuth client, a
 *   partner's key), whatever the member behind it may do.
 * - `always`: every post, whoever asks.
 */
export const Approvals = Schema.Literals(["never", "contributorsAndApplications", "always"]);
export type Approvals = typeof Approvals.Type;

/** The workspace chose which of its posts wait for an approval. */
export class ApprovalsChosen extends Domain.Event("ApprovalsChosen", { approvals: Approvals }) {}

/** Choose which of the workspace's posts wait for an approval. */
export class ChooseApprovals extends Domain.Command(
  "ChooseApprovals",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, approvals: Approvals },
    events: [ApprovalsChosen],
    rejects: [MissingPermission],
    reply: { approvals: Approvals },
  },
  {
    description:
      "Sets which of the workspace's posts wait for an approval before they get their time: never, those of contributors and applications, or always. Posts already waiting keep waiting. Needs organization:update.",
  },
) {}
