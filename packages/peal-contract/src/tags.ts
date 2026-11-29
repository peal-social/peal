import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { TagNameTaken } from "./tag-name-taken.ts";
import { TagNotFound } from "./tag-not-found.ts";
import { TooManyTags } from "./too-many-tags.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

/** The longest name a tag has. */
export const maxTagNameLength = 40;

/** The most tags a workspace keeps. */
export const maxTagsPerWorkspace = 100;

/** The most tags one post has. */
export const maxTagsPerPost = 10;

/**
 * The colours a tag takes: names of a palette each client draws with its
 * own theme, never a CSS value.
 */
export const TagColourSchema = Schema.Literals([
  "gray",
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
]).annotate({
  description:
    "A tag's colour: the name of a colour in the palette, which each client draws with its own theme.",
  identifier: "TagColour",
});

export type TagColour = typeof TagColourSchema.Type;

/** A tag's name: one line, without spaces around it. */
export const TagNameSchema = Schema.String.check(
  Schema.isBetweenLength(1, maxTagNameLength),
  Schema.makeFilter((name: string) => name === name.trim(), {
    expected: "a name without spaces around it",
  }),
  Schema.makeFilter(
    (name: string) => !/[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(name),
    {
      expected:
        "a name on one line, without control characters or marks that override its direction",
    }
  )
);

export const TagSchema = Schema.Struct({
  colour: TagColourSchema.annotateKey({ description: "The tag's colour." }),
  createdAt: InstantSchema.annotateKey({
    description: "When the tag was created, in UTC (ISO 8601).",
  }),
  id: Schema.String.annotateKey({ description: "The tag's id." }),
  name: Schema.String.annotateKey({
    description:
      "The tag's name. No other tag of the workspace has it, whatever its case.",
  }),
}).annotate({
  description:
    "A label a workspace files its posts under. Tags stay inside Peal: nothing of a tag goes out with a post.",
  identifier: "Tag",
});

export type Tag = typeof TagSchema.Type;

export const TagDetailsSchema = Schema.Struct({
  colour: TagColourSchema.annotateKey({ description: "The tag's colour." }),
  name: TagNameSchema.annotateKey({
    description: `The tag's name: ${String(maxTagNameLength)} characters at most, on one line, with no spaces at either end. No other tag of the workspace may have it, whatever its case.`,
  }),
}).annotate({
  description: "A tag's name and colour, as a member writes them.",
  identifier: "TagDetails",
});

export type TagDetails = typeof TagDetailsSchema.Type;

/** The tags a post is filed under: each once, ten at most. */
export const PostTagIdsSchema = Schema.Array(Schema.String).check(
  Schema.isMaxLength(maxTagsPerPost),
  Schema.makeFilter(
    (tagIds: readonly string[]) => new Set(tagIds).size === tagIds.length,
    { expected: "each tag once" }
  )
);

const tag = {
  tagId: Schema.String.annotate({ description: "The id of the tag." }),
};

/** A workspace's tags: the labels it files its posts under. */
export class TagsApi extends HttpApiGroup.make("posts.tags")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: Schema.Array(TagSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the workspace's tags, oldest first. A post names its tags by id (`tagIds`). Needs post:read.",
        summary: "List tags",
      })
    ),
    HttpApiEndpoint.post("create", "/", {
      error: [Forbidden, TagNameTaken, TooManyTags],
      headers: workspaceHeaders,

      payload: TagDetailsSchema,
      success: TagSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Adds a tag to the workspace: a name of ${maxTagNameLength} characters at most, on one line, which no other tag of the workspace has whatever its case, and a colour of the palette. A workspace keeps ${maxTagsPerWorkspace} tags at most. Needs post:update.`,
        summary: "Create a tag",
      })
    ),
    HttpApiEndpoint.patch("update", "/:tagId", {
      error: [Forbidden, TagNotFound, TagNameTaken],
      headers: workspaceHeaders,
      params: tag,
      payload: TagDetailsSchema,
      success: TagSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Gives a tag another name or colour. Its posts keep it. Needs post:update.",
        summary: "Update a tag",
      })
    ),
    HttpApiEndpoint.delete("delete", "/:tagId", {
      error: [Forbidden, TagNotFound],
      headers: workspaceHeaders,
      params: tag,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Deletes a tag, and takes it off every post that had it; the posts stay. Needs post:update.",
        summary: "Delete a tag",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/posts/tags") {}
