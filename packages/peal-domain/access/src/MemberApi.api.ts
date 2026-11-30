import * as Domain from "@alchemy.run/domain";
import { Access } from "./Access.model.ts";

/** What a person and a workspace's members reach: their workspaces, members, invitations, keys, security. */
export class MemberApi extends Domain.Api(
  "access",
  {
    model: Access,
    commands: [
      "CreateWorkspace",
      "RenameWorkspace",
      "ChangeSlug",
      "Invite",
      "CancelInvitation",
      "ChangeRole",
      "RemoveMember",
      "RequireTwoStep",
      "CreateKey",
      "RevokeKey",
      "DeleteWorkspace",
      "CloseAccount",
    ],
    views: ["Members", "Keys"],
    streams: [],
    queries: ["Workspaces", "BySlug"],
  },
  {
    description:
      "Who may act in a workspace: creating one, the workspaces you are in, finding one by its slug, its name and slug, inviting people, its members and their roles, its API keys, whether it requires two-step verification, deleting it, and closing your own account.",
  },
) {}
