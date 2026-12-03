import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Audience } from "./Audience.ts";
import { Kind } from "./Kind.ts";
import { NoticeId } from "./Notice.id.ts";

/** A workspace's members are to be told of a fact: who exactly is worked out next. */
export class NoticeIssued extends Domain.Event("NoticeIssued", {
  workspaceId: WorkspaceId,
  kind: Kind,
  audience: Audience,
  issuedAt: Schema.DateTimeUtc,
}) {}

/**
 * Tell a workspace's members of a fact another model recorded: in the app,
 * and by email for those who want it. The other model's policy sends it
 * with a notice id made from its event, and the same id as the command id.
 * A notice is told once, ever: one already asked for, or already resolved,
 * records nothing, whatever the second request says. It is never refused,
 * so the policy that sends it has nothing to handle.
 */
export class IssueNotice extends Domain.Command(
  "IssueNotice",
  {
    input: { noticeId: NoticeId, workspaceId: WorkspaceId, kind: Kind, audience: Audience },
    events: [NoticeIssued],
  },
  {
    description:
      "Tells a workspace's members of a fact another model recorded, once per notice id: in the app, and by email for those who want it.",
  },
) {}
