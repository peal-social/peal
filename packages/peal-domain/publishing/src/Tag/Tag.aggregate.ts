import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { updatePosts } from "../Permissions.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import { TagChanged } from "./ChangeTag.command.ts";
import { Colour, TagCreated } from "./CreateTag.command.ts";
import { RemoveTag, TagRemoved } from "./RemoveTag.command.ts";
import { TagId } from "./Tag.id.ts";
import { TagNotFound } from "./TagNotFound.rejection.ts";

export const TagState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Kept", { workspaceId: WorkspaceId, name: Schema.String, colour: Colour }),
  Schema.TaggedStruct("Removed", { workspaceId: WorkspaceId }),
]);
export type TagState = typeof TagState.Type;
export type KeptTag = Extract<TagState, { readonly _tag: "Kept" }>;

// Folding a tag's events. The aggregate and its view share these.
export const tagFold = {
  TagCreated: (_: TagState, e: TagCreated): TagState => ({
    _tag: "Kept",
    workspaceId: e.workspaceId,
    name: e.name,
    colour: e.colour,
  }),
  TagChanged: (s: TagState, e: TagChanged): TagState =>
    s._tag === "Kept" ? { ...s, name: e.name, colour: e.colour } : s,
  TagRemoved: (s: TagState, _: TagRemoved): TagState =>
    s._tag === "Kept" ? { _tag: "Removed", workspaceId: s.workspaceId } : s,
};

/** The tag, if the workspace has it. */
export const tagIn = (s: TagState, workspaceId: WorkspaceId): KeptTag | undefined =>
  s._tag === "Kept" && s.workspaceId === workspaceId ? s : undefined;

/** The tag's name, as a decision's reply says it. */
export const nameOfTag = (tag: TagState | ReadonlyArray<TagState>): string => {
  const s = "_tag" in tag ? tag : tag[0];
  return s?._tag === "Kept" ? s.name : "";
};

/** A label a workspace puts on its posts to find them again: a campaign, a theme, a client. */
export class Tag extends Domain.Aggregate(
  "Tag",
  {
    id: TagId,
    state: TagState,
    initial: { _tag: "Absent" },
    events: [TagCreated, TagChanged],
    commands: [RemoveTag],
    keyOf: (command) => command.tagId,
    decide: {
      RemoveTag: Effect.fn(function* (s, cmd) {
        if (s._tag !== "Kept") return yield* TagNotFound.make({ tagId: cmd.tagId });
        yield* memberWith(updatePosts, s.workspaceId);

        return [TagRemoved.make({ freedName: nameKeyOf(s.workspaceId, "tag", s.name) })];
      }),
    },
    evolve: {
      TagCreated: (s, e) => tagFold.TagCreated(s, e),
      TagChanged: (s, e) => tagFold.TagChanged(s, e),
      TagRemoved: (s, e) => tagFold.TagRemoved(s, e),
    },
  },
  { description: "A workspace's tag: a name and a colour to label posts with." },
) {}
