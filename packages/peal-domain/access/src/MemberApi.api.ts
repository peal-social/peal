import * as Domain from "@alchemy.run/domain";
import { Access } from "./Access.model.ts";

/** What a person and a workspace's members reach: workspaces, members, invitations, keys, security. */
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
    ],
    views: ["Members", "Keys"],
    streams: [],
    queries: [],
  },
  {
    description:
      "Who may act in a workspace: creating one, its name and slug, inviting people, its members and their roles, its API keys, and whether it requires two-step verification.",
  },
) {}
