import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameOf } from "../Saved/Name.id.ts";
import { LimitReached, Shelved } from "../Saved/Saved.aggregate.ts";
import { TagId } from "./Tag.id.ts";

// The old server's limits (`domain/tag.ts` on main).

/** The longest name a tag has. */
export const maxTagNameLength = 40;

/**
 * The colours a tag takes: names of the theme's palette, which each client
 * draws with its own tokens. Never a CSS value: a tag is written by one
 * member and shown to all.
 */
export const Colour = Schema.Literals([
  "gray",
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
]);
export type Colour = typeof Colour.Type;

/** What a member writes of a tag. */
export const TagDetails = { name: nameOf(maxTagNameLength), colour: Colour };

/** Another tag already has this id. */
export class TagExists extends Domain.Rejection(
  "TagExists",
  { tagId: TagId },
  { httpApiStatus: 409, description: "A tag already has this id." },
) {}

/** A member saved a tag: a label to find posts again by (a campaign, a theme, a client). */
export class TagCreated extends Domain.Event("TagCreated", {
  workspaceId: WorkspaceId,
  ...TagDetails,
}) {}

/** Save a tag, under a name no other tag of the workspace has, whatever its case. */
export class CreateTag extends Domain.Command(
  "CreateTag",
  {
    middleware: [Session, Audited],
    input: { tagId: TagId, workspaceId: WorkspaceId, ...TagDetails },
    events: [TagCreated, NameTaken, Shelved],
    rejects: [MissingPermission, NameInUse, LimitReached, TagExists],
    reply: { name: Schema.String },
  },
  {
    description:
      "Saves a tag: a name and a colour to label posts with. Its name is the workspace's only tag of that name, whatever its case; a workspace keeps 100 tags. Needs post:update.",
  },
) {}
