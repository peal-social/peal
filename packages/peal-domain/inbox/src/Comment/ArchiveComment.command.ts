import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ThreadId } from "../Thread/Thread.id.ts";
import { CommentId } from "./Comment.id.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";
import { Lookup } from "./Lookup.middleware.ts";

/**
 * A member set a comment aside: it needs no answer, or was dealt with
 * elsewhere. It carries where the comment lives, as a comment's first
 * event may be this one.
 */
export class CommentArchived extends Domain.Event("CommentArchived", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  threadId: ThreadId,
}) {}

/** Set a comment aside. Archiving one already archived records nothing. */
export class ArchiveComment extends Domain.Command(
  "ArchiveComment",
  {
    middleware: [Session, Audited, Lookup],
    input: { commentId: CommentId },
    events: [CommentArchived],
    rejects: [MissingPermission, CommentNotFound],
  },
  { description: "Sets a comment aside: it needs no answer. Needs inbox:reply." },
) {}
