import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { NameKey } from "../Saved/Name.id.ts";
import { TagDetails } from "./CreateTag.command.ts";
import { TagId } from "./Tag.id.ts";
import { TagNotFound } from "./TagNotFound.rejection.ts";

/**
 * A member renamed or recoloured a tag; the posts that have it keep it.
 * `freedName` is the name it had, when it has another now, which
 * `TagTidying` lets go.
 */
export class TagChanged extends Domain.Event("TagChanged", {
  ...TagDetails,
  freedName: Schema.NullOr(NameKey),
}) {}

/** Give a tag another name or colour. */
export class ChangeTag extends Domain.Command(
  "ChangeTag",
  {
    middleware: [Session, Audited],
    input: { tagId: TagId, workspaceId: WorkspaceId, ...TagDetails },
    events: [TagChanged, NameTaken],
    rejects: [MissingPermission, TagNotFound, NameInUse],
    reply: { name: Schema.String },
  },
  {
    description:
      "Gives a tag another name or colour. The posts that have it keep it. Needs post:update.",
  },
) {}
