import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { NameKey } from "../Saved/Name.id.ts";
import { TagId } from "./Tag.id.ts";
import { TagNotFound } from "./TagNotFound.rejection.ts";

/**
 * A member removed a tag. The posts that had it keep its id, which no
 * reader shows any longer; tagging a post with it again is refused.
 * `TagTidying` lets its name go and stops counting it.
 */
export class TagRemoved extends Domain.Event("TagRemoved", { freedName: NameKey }) {}

/** Remove a tag. */
export class RemoveTag extends Domain.Command(
  "RemoveTag",
  {
    middleware: [Session, Audited],
    input: { tagId: TagId },
    events: [TagRemoved],
    rejects: [MissingPermission, TagNotFound],
  },
  {
    description:
      "Removes a tag. Posts no longer show it, and none can be given it again. Needs post:update.",
  },
) {}
