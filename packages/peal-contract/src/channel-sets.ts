import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { ChannelSetNameTaken } from "./channel-set-name-taken.ts";
import { ChannelSetNotFound } from "./channel-set-not-found.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { PostContentInvalid } from "./post-content-invalid.ts";
import { ChannelOptionsSchema } from "./target-options.ts";
import type { ChannelOptions } from "./target-options.ts";
import { TooManyChannelSets } from "./too-many-channel-sets.ts";
import { UnknownChannels } from "./unknown-channels.ts";
import { AllowanceReasonSchema } from "./usage-allowance-reached.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

/** The longest name a channel set has. */
export const maxChannelSetNameLength = 60;

/** The most channels one set holds. */
export const maxChannelsPerSet = 50;

/** The most channel sets a workspace keeps. */
export const maxChannelSetsPerWorkspace = 50;

/** The most channel sets one post names. */
export const maxChannelSetsPerPost = 10;

const optionsOnce = Schema.Array(ChannelOptionsSchema).check(
  Schema.makeFilter(
    (list: readonly ChannelOptions[]) =>
      new Set(list.map(({ channelId }) => channelId)).size === list.length,
    { expected: "options for each channel once" }
  )
);

const UuidSchema = Schema.String.annotate({ format: "uuid" });

export const ChannelSetSchema = Schema.Struct({
  channelIds: Schema.Array(UuidSchema).annotateKey({
    description: "The ids of the set's channels as saved, in the order chosen.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the set was created, in UTC (ISO 8601).",
  }),
  id: UuidSchema.annotateKey({ description: "The channel set's id." }),
  name: Schema.String.annotateKey({
    description:
      "The set's name. No other set of the workspace has it, whatever its case.",
  }),
  options: Schema.Array(ChannelOptionsSchema).annotateKey({
    description:
      "The options posts made with the set take on some of its channels, where the post gives none.",
  }),
  unavailableChannelIds: Schema.Array(UuidSchema).annotateKey({
    description:
      "Those of `channelIds` disconnected since: a post made with the set skips them, and says so in its `warnings`.",
  }),
}).annotate({
  description:
    "A selection of the workspace's channels kept under a name, with the options posts take on some of them. A post names it in `channelSets` instead of listing its channels.",
  identifier: "ChannelSet",
});

export type ChannelSet = typeof ChannelSetSchema.Type;

export const ChannelSetDetailsSchema = Schema.Struct({
  channelIds: Schema.NonEmptyArray(UuidSchema)
    .check(
      Schema.isMaxLength(maxChannelsPerSet),
      Schema.makeFilter(
        (channelIds: readonly string[]) =>
          new Set(channelIds).size === channelIds.length,
        { expected: "each channel once" }
      )
    )
    .annotateKey({
      description: `The ids of the set's channels, in order, 1 to ${String(maxChannelsPerSet)}, each once, as \`channels.list\` answers them. Each must be connected now.`,
    }),
  name: Schema.String.check(
    Schema.isBetweenLength(1, maxChannelSetNameLength),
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
  ).annotateKey({
    description: `The set's name: ${String(maxChannelSetNameLength)} characters at most, on one line, with no spaces at either end. No other set of the workspace may have it, whatever its case.`,
  }),
  options: Schema.optionalKey(optionsOnce).annotateKey({
    description:
      "The options posts made with the set take on some of its channels, once per channel. Unfinished options are kept, and checked when a post that takes them is scheduled. Left out, none.",
  }),
}).annotate({
  description:
    "A channel set's name, channels and options, as a member writes them.",
  identifier: "ChannelSetDetails",
});

export type ChannelSetDetails = typeof ChannelSetDetailsSchema.Type;

/** The channel sets a post names: each by its id or its name. */
export const ChannelSetReferencesSchema = Schema.Array(
  Schema.String.check(Schema.isBetweenLength(1, 100))
).check(Schema.isMaxLength(maxChannelSetsPerPost));

const droppedDescription =
  "The ids of the channels left out, which are no longer connected.";

export const PostWarningSchema = Schema.Union([
  Schema.TaggedStruct("channelsDropped", {
    channelIds: Schema.Array(UuidSchema).annotateKey({
      description: droppedDescription,
    }),
    channelSetId: UuidSchema.annotateKey({
      description: "The id of the channel set they belong to.",
    }),
    channelSetName: Schema.String.annotateKey({
      description: "The channel set's name.",
    }),
  }),
  Schema.TaggedStruct("queueChannelsDropped", {
    channelIds: Schema.Array(UuidSchema).annotateKey({
      description: droppedDescription,
    }),
    queueId: UuidSchema.annotateKey({
      description: "The id of the queue they belong to.",
    }),
    queueName: Schema.String.annotateKey({ description: "The queue's name." }),
  }),
  Schema.TaggedStruct("xNotBilled", {
    channelIds: Schema.Array(UuidSchema).annotateKey({
      description:
        "The ids of its channels on X that the billing account cannot pay for now.",
    }),
    reason: AllowanceReasonSchema.annotateKey({
      description: "Why, as UsageAllowanceReached says it.",
    }),
  }),
]).annotate({
  description:
    "Something a post was made without, or will meet, which its request should know of. `channelsDropped`: channels of a set it named are no longer connected, so it goes to the set's other channels only. `queueChannelsDropped`: added to a queue without naming channels, it goes to the queue's, and these are no longer connected. `xNotBilled`: on a server that bills, its channels on X, billed at X's rates, that the billing account cannot pay for now; the post is made all the same, and they fail when due, with nothing sent, unless that changes. Only `posts.validate` answers `xNotBilled`.",
  identifier: "PostWarning",
});

export type PostWarning = typeof PostWarningSchema.Type;

const set = {
  channelSetId: UuidSchema.annotate({
    description: "The channel set's id, as `channels.sets.list` answers it.",
  }),
};

/** A workspace's channel sets: selections of channels kept under a name. */
export class ChannelSetsApi extends HttpApiGroup.make("channels.sets")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: Schema.Array(ChannelSetSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the workspace's channel sets, oldest first, each with the channels it keeps and those of them disconnected since (`unavailableChannelIds`). Needs post:read and channel:read.",
        externalDocs: docsLink(
          "/guides/posts/organise",
          "Tags, signatures and channel sets"
        ),
        summary: "List channel sets",
      })
    ),
    HttpApiEndpoint.post("create", "/", {
      error: [
        Forbidden,
        ChannelSetNameTaken,
        TooManyChannelSets,
        UnknownChannels,
        PostContentInvalid,
      ],
      headers: workspaceHeaders,

      payload: ChannelSetDetailsSchema,
      success: ChannelSetSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Saves a selection of the workspace's channels under a name no other set of the workspace has whatever its case, ${maxChannelsPerSet} channels at most, with the options posts take on those whose platform has some (\`TargetOptions\`, of the channel's platform; unfinished options are kept, and checked when a post that takes them is scheduled). A post names a set by its id or its name (\`channelSets\`) instead of listing its channels. A workspace keeps ${maxChannelSetsPerWorkspace} sets at most. Needs post:update and channel:read.`,
        externalDocs: docsLink(
          "/guides/posts/organise",
          "Tags, signatures and channel sets"
        ),
        summary: "Create a channel set",
      })
    ),
    HttpApiEndpoint.put("update", "/:channelSetId", {
      error: [
        Forbidden,
        ChannelSetNotFound,
        ChannelSetNameTaken,
        UnknownChannels,
        PostContentInvalid,
      ],
      headers: workspaceHeaders,
      params: set,
      payload: ChannelSetDetailsSchema,
      success: ChannelSetSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Replaces a set's name, channels and options: every channel must be connected now, so this is also how a disconnected one is taken out. Posts made with the set before keep their channels. Needs post:update and channel:read.",
        externalDocs: docsLink(
          "/guides/posts/organise",
          "Tags, signatures and channel sets"
        ),
        summary: "Update a channel set",
      })
    ),
    HttpApiEndpoint.delete("delete", "/:channelSetId", {
      error: [Forbidden, ChannelSetNotFound],
      headers: workspaceHeaders,
      params: set,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Deletes a channel set. Its channels, and the posts made with it, stay. Needs post:update.",
        externalDocs: docsLink(
          "/guides/posts/organise",
          "Tags, signatures and channel sets"
        ),
        summary: "Delete a channel set",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/channels/sets") {}
