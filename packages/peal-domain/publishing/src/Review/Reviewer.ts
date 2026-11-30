import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { LinkId } from "./Link.id.ts";

/**
 * Who wrote a comment or decided through a link: a member of the
 * workspace (an API key counts as the member who made it), or a visitor,
 * someone without a social account who came through a link and gave a name.
 * Stored: add a kind or a field, never rename or remove one.
 */
export const Reviewer = Schema.Union([
  Schema.TaggedStruct("Member", { userId: UserId }),
  Schema.TaggedStruct("Visitor", { linkId: LinkId, name: Schema.String }),
]);
export type Reviewer = typeof Reviewer.Type;
