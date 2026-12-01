import type { Option } from "effect";
import { Schema } from "effect";
import type { Colour } from "peal-domain-publishing/Tag/CreateTag.command";
import { TagDetails as TagDetailsFields } from "peal-domain-publishing/Tag/CreateTag.command";
import { maxTagsPerPost } from "peal-domain-publishing/Tag/TagPost.command";

// What a workspace's tag is to its screens, what a post's tags are among
// the workspace's, and how a member changes them.

export type TagColour = typeof Colour.Type;

/** One of the workspace's tags, as its card shows it. */
export interface Tag {
  readonly id: string;
  readonly name: string;
  readonly colour: TagColour;
}

/**
 * What a tag is saved with, as the model takes it: a name on one line,
 * and a colour of the palette.
 */
export const TagDetailsSchema = Schema.Struct(TagDetailsFields);

export type TagDetails = typeof TagDetailsSchema.Type;

/**
 * The post's tags, in the workspace's order. An id the workspace no longer
 * has, as a tag deleted meanwhile, names nothing.
 */
export const tagsOf = (
  tagIds: readonly string[],
  tags: readonly Tag[]
): readonly Tag[] => tags.filter(({ id }) => tagIds.includes(id));

/** Whether a post with these tags may take one more. */
export const hasRoomForTag = (tagIds: readonly string[]): boolean =>
  tagIds.length < maxTagsPerPost;

/**
 * The tags with one added or taken off, in the workspace's order, without
 * those the workspace no longer has. Adding one to a post that is full
 * changes nothing.
 */
export const withTag = (
  tagIds: readonly string[],
  tags: readonly Tag[],
  tagId: string,
  chosen: boolean
): readonly string[] => {
  const known = tagsOf(tagIds, tags).map(({ id }) => id);

  if (chosen && !known.includes(tagId) && !hasRoomForTag(known)) {
    return known;
  }

  return tags.flatMap(({ id }) => {
    const kept = id === tagId ? chosen : known.includes(id);

    return kept ? [id] : [];
  });
};

/** A tag as a form holds it. */
export interface TagDraft {
  readonly colour: TagColour;
  readonly name: string;
}

export const emptyTagDraft: TagDraft = { colour: "gray", name: "" };

const decodeDetails = Schema.decodeUnknownOption(TagDetailsSchema);

/** What the form would save, if the model would take it. */
export const tagDetailsOf = (draft: TagDraft): Option.Option<TagDetails> =>
  decodeDetails({ colour: draft.colour, name: draft.name.trim() });
