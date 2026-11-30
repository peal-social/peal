import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { CommentId } from "./Comment.id.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";
import { Lookup } from "./Lookup.middleware.ts";

/** A member brought an archived comment back among those that wait. */
export class CommentOpened extends Domain.Event("CommentOpened", {}) {}

/** Bring an archived comment back. A comment never archived records nothing. */
export class OpenComment extends Domain.Command(
  "OpenComment",
  {
    middleware: [Session, Audited, Lookup],
    input: { commentId: CommentId },
    events: [CommentOpened],
    rejects: [MissingPermission, CommentNotFound],
  },
  { description: "Brings an archived comment back among those that wait. Needs inbox:reply." },
) {}
