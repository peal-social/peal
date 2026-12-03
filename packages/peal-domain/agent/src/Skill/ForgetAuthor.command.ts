import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** A person who closed their account is to be forgotten as the author of the workspace's skills; removed next with its trace. */
export class AuthorForgotten extends Domain.Event("AuthorForgotten", { userId: UserId }) {}

/**
 * Forget a person as the author of the workspace's skills, which stay the
 * workspace's (`authorId` null). Internal: the server sends it when the
 * person's account closes, named after them. Never refused.
 */
export class ForgetAuthor extends Domain.Command(
  "ForgetAuthor",
  {
    input: { workspaceId: WorkspaceId, userId: UserId },
    events: [AuthorForgotten],
  },
  {
    description:
      "Forgets who wrote the workspace's skills a closing account wrote; the skills stay.",
  },
) {}
